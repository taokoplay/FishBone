import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { TaokoPlayError } from "./errors.js";
const DAY = 86_400_000;
const BEIJING_OFFSET = 8 * 3_600_000;
const MAX_SPAN = 31 * DAY - 1;
const MAX_ROWS = 500;
const dateAt = (ms) => new Date(ms + BEIJING_OFFSET).toISOString().slice(0, 10);
const dayEnd = (ms) => (Math.floor((ms + BEIJING_OFFSET) / DAY) + 1) * DAY - BEIJING_OFFSET;
/** A single desktop host explicitly drives foreground sessions. Latest durable revisions win on retry. */
export class UsageReports {
    file;
    deviceId;
    info;
    version;
    wall;
    mono;
    ledger;
    active;
    acknowledgedOpen;
    pending;
    generation = 0;
    constructor(file, deviceId, info, version, wall = Date.now, mono = () => performance.now()) {
        this.file = file;
        this.deviceId = deviceId;
        this.info = info;
        this.version = version;
        this.wall = wall;
        this.mono = mono;
    }
    begin(reason) {
        if (this.active)
            return;
        const ledger = this.load();
        if (ledger.rows.length >= MAX_ROWS)
            throw new TaokoPlayError("storage_unavailable", "使用统计队列已满");
        const wallStart = this.wall();
        const monoStart = this.mono();
        const id = randomUUID();
        const stamp = new Date(wallStart).toISOString();
        this.commit({ ...ledger, rows: [...ledger.rows, {
                    usage_session_id: id, revision: 1, started_at: stamp, observed_until: stamp,
                    status: "open", start_reason: reason, duration_ms: 0,
                    daily_totals: [{ date: dateAt(wallStart), duration_ms: 0 }],
                    client_info: this.info(), collector_version: this.version, time_quality: "normal",
                }] });
        this.active = { id, wallStart, monoStart };
    }
    checkpoint() { this.update(false); }
    end() { this.update(true); }
    clear() {
        this.generation++;
        this.active = undefined;
        this.acknowledgedOpen = undefined;
        this.ledger = undefined;
        rmSync(this.file, { force: true });
    }
    async flush(send) {
        if (this.pending)
            return this.pending;
        const ledger = this.load();
        if ((ledger.retryNotBefore ?? 0) > this.wall())
            return 0;
        const sessions = ledger.rows.filter(row => row.usage_session_id !== this.acknowledgedOpen?.id ||
            row.revision > this.acknowledgedOpen.revision).slice(0, 50);
        const batchId = randomUUID();
        while (sessions.length) {
            const payload = Buffer.from(JSON.stringify({ schema_version: 1, batch_id: batchId,
                device_id: this.deviceId(), sdk_version: this.version, sessions }));
            if (payload.length <= 128 * 1024) {
                const generation = this.generation;
                this.pending = this.deliver(send, payload, batchId, sessions, generation);
                try {
                    return await this.pending;
                }
                finally {
                    this.pending = undefined;
                }
            }
            sessions.pop();
        }
        return 0;
    }
    update(end) {
        const active = this.active;
        if (!active)
            return;
        const ledger = this.load();
        const row = ledger.rows.find(item => item.usage_session_id === active.id);
        const elapsed = Math.max(row.duration_ms, Math.floor(this.mono() - active.monoStart));
        const duration = Math.min(MAX_SPAN, elapsed);
        const until = active.wallStart + duration;
        const timeQuality = row.time_quality === "clockChanged" || Math.abs(this.wall() - until) > 60_000
            ? "clockChanged" : "normal";
        if (!end && duration < MAX_SPAN && duration === row.duration_ms && timeQuality === row.time_quality)
            return;
        const days = [];
        for (let cursor = active.wallStart; cursor <= until; cursor = dayEnd(cursor)) {
            days.push({ date: dateAt(cursor), duration_ms: Math.min(dayEnd(cursor), until) - cursor });
        }
        const stamp = new Date(until).toISOString();
        const next = { ...row, revision: row.revision + 1, duration_ms: duration,
            observed_until: stamp, daily_totals: days, time_quality: timeQuality };
        if (duration === MAX_SPAN || end) {
            next.status = duration === MAX_SPAN ? "interrupted" : "completed";
            next.ended_at = stamp;
            next.end_reason = duration === MAX_SPAN ? "localLimit" : "background";
        }
        this.commit({ ...ledger, rows: ledger.rows.map(item => item === row ? next : item) });
        if (next.status !== "open") {
            this.active = undefined;
            if (this.acknowledgedOpen?.id === active.id)
                this.acknowledgedOpen = undefined;
        }
    }
    load() {
        if (this.ledger)
            return this.ledger;
        const deviceHash = createHash("sha256").update(this.deviceId()).digest("hex");
        let ledger;
        try {
            ledger = JSON.parse(readFileSync(this.file, "utf8"));
            if (ledger.version !== 1 || ledger.deviceHash !== deviceHash || !Array.isArray(ledger.rows) ||
                ledger.rows.length > MAX_ROWS || ledger.rows.some(row => !row || typeof row.usage_session_id !== "string" ||
                !Number.isSafeInteger(row.revision) || !["open", "completed", "interrupted"].includes(row.status))) {
                throw new Error("Invalid usage ledger");
            }
        }
        catch (error) {
            if (error.code !== "ENOENT") {
                throw new TaokoPlayError("storage_unavailable", "无法读取使用统计队列");
            }
            return this.ledger = { version: 1, deviceHash, rows: [] };
        }
        if (ledger.rows.some(row => row.status === "open")) {
            this.commit({ ...ledger, rows: ledger.rows.map(row => row.status === "open" ? {
                    ...row, revision: row.revision + 1, status: "interrupted", ended_at: row.observed_until, end_reason: "recovered",
                } : row) });
            return this.ledger;
        }
        return this.ledger = ledger;
    }
    commit(ledger) {
        try {
            mkdirSync(dirname(this.file), { recursive: true });
            const temporary = `${this.file}.${process.pid}.tmp`;
            writeFileSync(temporary, JSON.stringify(ledger), { mode: 0o600 });
            renameSync(temporary, this.file);
            this.ledger = ledger;
        }
        catch {
            throw new TaokoPlayError("storage_unavailable", "无法保存使用统计队列");
        }
    }
    async deliver(send, payload, batchId, sessions, generation) {
        const submitted = new Map(sessions.map(row => [row.usage_session_id, row]));
        let raw;
        try {
            raw = JSON.parse((await send(payload, () => generation === this.generation)).toString("utf8"));
        }
        catch (error) {
            if (generation !== this.generation)
                return 0;
            const retry = error instanceof TaokoPlayError ? error.retryAfter : undefined;
            const seconds = typeof retry === "number" && Number.isFinite(retry) && retry > 0 ? retry : 60;
            this.commit({ ...this.load(), retryNotBefore: this.wall() + seconds * 1000 });
            if (error instanceof SyntaxError)
                throw new TaokoPlayError("malformed_response", "使用统计回执无法解码");
            throw error;
        }
        if (generation !== this.generation)
            return 0;
        const receipt = raw;
        const confirmed = new Map();
        let accepted = 0;
        if (receipt?.schemaVersion !== 1 || receipt.batchId !== batchId || !Array.isArray(receipt.results) ||
            receipt.results.length !== sessions.length) {
            throw new TaokoPlayError("malformed_response", "使用统计回执不匹配");
        }
        const seen = new Set();
        for (const item of receipt.results) {
            const row = item && submitted.get(item.usageSessionId);
            if (!row || row.revision !== item.submittedRevision || seen.has(row.usage_session_id)) {
                throw new TaokoPlayError("malformed_response", "使用统计回执版本不匹配");
            }
            seen.add(row.usage_session_id);
            if (item.disposition === "rejected" && item.retryable === false) {
                confirmed.set(row.usage_session_id, row.revision);
            }
            else if (["accepted", "duplicate", "superseded"].includes(item.disposition) &&
                Number.isSafeInteger(item.durableRevision) && item.durableRevision >= row.revision) {
                confirmed.set(row.usage_session_id, row.revision);
                accepted++;
            }
            else {
                throw new TaokoPlayError("malformed_response", "使用统计回执状态无效");
            }
        }
        const ledger = this.load();
        const rows = ledger.rows.filter(row => row.status === "open" || row.revision !== confirmed.get(row.usage_session_id));
        this.commit({ version: 1, deviceHash: ledger.deviceHash, rows });
        const activeId = this.active?.id;
        const openRevision = activeId && confirmed.get(activeId);
        if (activeId && openRevision)
            this.acknowledgedOpen = { id: activeId, revision: openRevision };
        return accepted;
    }
}
