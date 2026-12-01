import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { TaokoPlayError } from "./errors.js";
/**
 * 登录事件可靠性层。
 *
 * 每次 `reportLogin()` 先把事件持久化到本地账本，再有限重试发送；服务端用 `event_id`
 * 幂等去重，所以重传不会重复计数。只有收到精确匹配的 ACK（eventId + 北京日期）
 * 才把事件从账本删除。
 *
 * 账本是不可信输入：恢复前校验版本、作用域、长度、时间形状与去重。
 */
export const LOGIN_EVENT_PATH = "/api/open/v2/stats/login-event";
/** 单个作用域最多保留的事件数；限制长期离线与错误调用的本地成本。 */
export const MAX_LOGIN_EVENTS = 128;
/** blocked 事件最多保留数；只用于诊断，不阻塞新登录。 */
export const MAX_BLOCKED_EVENTS = 32;
/** 账本文件硬上限。 */
export const MAX_LOGIN_LEDGER_BYTES = 256 * 1024;
/** 单轮补传最多处理的事件数。 */
const FLUSH_BATCH = 16;
/** 单轮（含排队、重试）总预算（毫秒）。 */
const ROUND_BUDGET_MS = 60_000;
/** 基于文件的原子持久化：临时文件 + rename，保证不会读到半截内容。 */
export class FileLoginPersistence {
    file;
    constructor(file) {
        this.file = file;
    }
    read() {
        try {
            if (!existsSync(this.file))
                return null;
            const stats = statSync(this.file);
            if (!stats.isFile() || stats.isSymbolicLink() || stats.size > MAX_LOGIN_LEDGER_BYTES) {
                throw new TaokoPlayError("corrupt_store", "登录账本不是合法文件");
            }
            const bytes = readFileSync(this.file);
            if (bytes.length > MAX_LOGIN_LEDGER_BYTES)
                throw new TaokoPlayError("corrupt_store", "登录账本超过上限");
            return bytes;
        }
        catch (error) {
            if (error instanceof TaokoPlayError)
                throw error;
            throw new TaokoPlayError("storage_unavailable", "登录账本读取失败");
        }
    }
    write(data) {
        try {
            const directory = dirname(this.file);
            mkdirSync(directory, { recursive: true });
            const temporary = `${this.file}.${process.pid}.tmp`;
            writeFileSync(temporary, data, { mode: 0o600 });
            renameSync(temporary, this.file);
        }
        catch {
            throw new TaokoPlayError("storage_unavailable", "登录账本写入失败");
        }
    }
}
/** 测试用内存持久化。 */
export class MemoryLoginPersistence {
    data = null;
    writes = [];
    read() {
        return this.data ? Buffer.from(this.data) : null;
    }
    write(data) {
        this.writes.push(Buffer.from(data));
        this.data = Buffer.from(data);
    }
}
/**
 * 单作用域登录事件协调器：所有网络等待后再校验 generation，清除后迟到 ACK 不可写回。
 */
export class LoginCoordinator {
    persistence;
    scope;
    now;
    sleep;
    ledger;
    generation = 0;
    suspended = false;
    busy = false;
    waiters = [];
    /**
     * @param persistence 持久化实现。
     * @param scope 作用域键（baseURL + clientId + 存储域）。
     * @param now 可注入的时钟，仅测试使用。
     * @param sleep 可注入的休眠，仅测试使用。
     */
    constructor(persistence, scope, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
        this.persistence = persistence;
        this.scope = scope;
        this.now = now;
        this.sleep = sleep;
        const data = persistence.read();
        if (data) {
            const decoded = decodeLedger(data, scope);
            if (!decoded)
                throw new TaokoPlayError("corrupt_store", "登录账本损坏或作用域不匹配");
            this.ledger = decoded;
        }
        else {
            this.ledger = { version: 1, scope, records: [] };
        }
    }
    /** 当前代际；清理后旧代际的调用会被拒绝。 */
    epoch() {
        return this.generation;
    }
    /**
     * 把事件加入队列；必须先落盘，容量满或存储故障时不发送未持久化事件。
     * @param event 待入队事件。
     * @param expectedGeneration 调用开始时捕获的代际。
     */
    enqueue(event, expectedGeneration) {
        this.check(expectedGeneration ?? this.generation);
        if (!isValidEvent(event))
            throw new TaokoPlayError("corrupt_store", "登录事件不合法");
        if (this.ledger.records.some((r) => r.event.event_id === event.event_id)) {
            throw new TaokoPlayError("corrupt_store", "登录事件重复");
        }
        const next = { ...this.ledger, records: [...this.ledger.records] };
        const blocked = next.records.filter((r) => r.blocked).length;
        if (next.records.length - blocked >= MAX_LOGIN_EVENTS)
            throw new TaokoPlayError("capacity_exceeded", "登录队列已满");
        // 只淘汰 blocked 诊断，永不删除可发送事件。
        while (next.records.filter((r) => r.blocked).length >= MAX_BLOCKED_EVENTS) {
            const index = next.records.findIndex((r) => r.blocked);
            if (index < 0)
                break;
            next.records.splice(index, 1);
        }
        next.records.push({ event, blocked: false });
        this.commit(next);
    }
    /**
     * 发送单个事件；只有收到精确 ACK 并完成本地清理后才返回。
     * @param eventId 事件 ID。
     * @param sender 发送函数。
     * @param expectedGeneration 调用开始时捕获的代际。
     * @returns 登录回执。
     */
    async deliver(eventId, sender, expectedGeneration) {
        const token = expectedGeneration ?? this.generation;
        const deadline = this.now() + ROUND_BUDGET_MS;
        await this.acquire(deadline);
        try {
            this.check(token);
            const record = this.ledger.records.find((r) => r.event.event_id === eventId);
            if (!record)
                throw new TaokoPlayError("cleared", "事件已被清理");
            return await this.sendRecord(record, token, deadline, sender);
        }
        finally {
            this.release();
        }
    }
    /**
     * 补传已存在事件，不创建新事件；每轮最多 16 条且共享 60 秒预算。
     * @param sender 发送函数。
     * @param expectedGeneration 调用开始时捕获的代际。
     * @returns 已确认并完成本地清理的事件数。
     */
    async flush(sender, expectedGeneration) {
        const token = expectedGeneration ?? this.generation;
        const deadline = this.now() + ROUND_BUDGET_MS;
        await this.acquire(deadline);
        try {
            this.check(token);
            const events = this.ledger.records.filter((r) => !r.blocked).slice(0, FLUSH_BATCH).map((r) => r.event);
            let count = 0;
            for (const event of events) {
                try {
                    await this.sendEvent(event, token, deadline, sender);
                    count += 1;
                }
                catch (error) {
                    if (error instanceof TaokoPlayError && error.serverCode === "event_expired")
                        continue;
                    if (error instanceof TaokoPlayError && (error.code === "cleared" || error.code === "deadline"))
                        throw error;
                    // 其它错误（限流、网络）结束本轮，下个调度机会再试。
                    break;
                }
            }
            return count;
        }
        finally {
            this.release();
        }
    }
    /** 查询本地队列状态，不触发网络。 */
    status() {
        return {
            pendingCount: this.ledger.records.length,
            blockedCount: this.ledger.records.filter((r) => r.blocked).length,
            cooldownUntil: this.ledger.cooldownUntil
        };
    }
    /** 清空本作用域待发事件；不删除服务端已接收记录。 */
    clear() {
        this.generation += 1;
        this.suspended = true;
        const pending = [...this.waiters];
        this.waiters = [];
        pending.forEach((w) => w.reject(new TaokoPlayError("cleared", "登录队列已清理")));
        this.commit({ version: 1, scope: this.scope, records: [] });
        this.suspended = false;
    }
    /** 发送单条记录的包装：按 event_id 查找并委托 sendEvent。 */
    async sendRecord(record, token, deadline, sender) {
        if (record.blocked)
            throw new TaokoPlayError("business", "事件已被服务端拒绝", { serverCode: "blocked" });
        return this.sendEvent(record.event, token, deadline, sender);
    }
    /** 真正的发送循环：最多 3 次尝试，指数退避，精确 ACK 后提交。 */
    async sendEvent(event, token, deadline, sender) {
        this.check(token);
        if (this.ledger.cooldownUntil && Date.parse(this.ledger.cooldownUntil) > this.now()) {
            throw new TaokoPlayError("cooldown", "服务端冷却中", { retryAfter: Math.ceil((Date.parse(this.ledger.cooldownUntil) - this.now()) / 1000) });
        }
        // 每次重试必须生成同样的明文字节：按键排序后序列化。
        const payload = Buffer.from(JSON.stringify(sortKeys(event)), "utf8");
        for (let attempt = 0; attempt < 3; attempt += 1) {
            this.check(token);
            if (this.now() >= deadline)
                throw new TaokoPlayError("deadline", "登录事件发送预算耗尽");
            try {
                const data = await sender(payload);
                this.check(token);
                const ack = parseAcknowledgement(data);
                if (!ack || ack.eventId !== event.event_id || ack.date !== beijingDate(event.occurred_at)) {
                    throw new TaokoPlayError("invalid_acknowledgement", "登录 ACK 与事件不匹配");
                }
                // ACK 只删除对应事件，不丢并发入队的新事件。
                const next = {
                    ...this.ledger,
                    records: this.ledger.records.filter((r) => r.event.event_id !== event.event_id),
                    cooldownUntil: undefined
                };
                this.commit(next);
                return { counted: ack.counted, date: ack.date };
            }
            catch (error) {
                this.check(token);
                const failure = error instanceof TaokoPlayError ? error : TaokoPlayError.fromUnknown(error);
                if (failure.code === "cleared" || failure.code === "deadline")
                    throw failure;
                if (failure.isTransient) {
                    // 限流一律结束本轮，不提前耗尽 Retry-After；冷却持久化跨实例生效。
                    if (failure.code === "rate_limited") {
                        const seconds = typeof failure.retryAfter === "number" && failure.retryAfter > 0 ? Math.max(1, failure.retryAfter) : 60;
                        this.commit({ ...this.ledger, cooldownUntil: new Date(this.now() + seconds * 1000).toISOString() });
                        throw failure;
                    }
                    if (failure.code === "server_unavailable" && typeof failure.retryAfter === "number" && failure.retryAfter > 0) {
                        this.commit({ ...this.ledger, cooldownUntil: new Date(this.now() + failure.retryAfter * 1000).toISOString() });
                        throw failure;
                    }
                    if (attempt < 2) {
                        await this.sleep(2 ** attempt * (0.8 + Math.random() * 0.4) * 1000);
                        continue;
                    }
                    throw failure;
                }
                // 协议/认证拒绝：标记 blocked，不自动重放。
                this.markBlocked(event.event_id);
                throw failure;
            }
        }
        throw new TaokoPlayError("deadline", "登录事件发送预算耗尽");
    }
    markBlocked(eventId) {
        const next = {
            ...this.ledger,
            records: this.ledger.records.map((r) => r.event.event_id === eventId ? { ...r, blocked: true } : r)
        };
        while (next.records.filter((r) => r.blocked).length > MAX_BLOCKED_EVENTS) {
            const index = next.records.findIndex((r) => r.blocked);
            if (index < 0)
                break;
            next.records.splice(index, 1);
        }
        this.commit(next);
    }
    check(token) {
        if (this.generation !== token || this.suspended)
            throw new TaokoPlayError("cleared", "登录队列已清理");
    }
    commit(next) {
        const bytes = Buffer.from(JSON.stringify(next), "utf8");
        if (next.records.length > MAX_LOGIN_EVENTS || bytes.length > MAX_LOGIN_LEDGER_BYTES) {
            throw new TaokoPlayError("capacity_exceeded", "登录账本超过上限");
        }
        this.persistence.write(bytes);
        this.ledger = next;
    }
    /** FIFO 所有权：等待也有硬截止，不长期挂起调用方。 */
    async acquire(deadline) {
        if (!this.busy) {
            this.busy = true;
            return;
        }
        await new Promise((resolve, reject) => {
            // waiter：等待 FIFO 所有权的排队项；被 release 唤醒时已经轮到自己持锁。
            const waiter = {
                resolve: () => { clearTimeout(timer); resolve(); },
                reject: (error) => { clearTimeout(timer); reject(error); }
            };
            const timer = setTimeout(() => {
                const index = this.waiters.indexOf(waiter);
                if (index >= 0)
                    this.waiters.splice(index, 1);
                reject(new TaokoPlayError("deadline", "等待登录队列所有权超时"));
            }, Math.max(1, deadline - this.now()));
            this.waiters.push(waiter);
        });
    }
    /** 把所有权交给下一个等待者（busy 保持 true），没有等待项才标记空闲。 */
    release() {
        const next = this.waiters.shift();
        if (next)
            next.resolve();
        else
            this.busy = false;
    }
}
/**
 * 创建新的登录事件。
 * @param deviceId 设备标识。
 * @param clientInfo 发生时的设备信息快照。
 * @returns 新事件。
 */
export function createLoginEvent(deviceId, clientInfo) {
    const occurredAt = new Date();
    return {
        device_id: deviceId,
        ...(clientInfo && Object.keys(clientInfo).length ? { client_info: clientInfo } : {}),
        event_id: randomUUID(),
        occurred_at: formatCanonicalUTC(occurredAt)
    };
}
/**
 * 格式化为服务端要求的规范 UTC 毫秒时间。
 * @param date 任意日期。
 * @returns `YYYY-MM-DDTHH:mm:ss.sssZ`。
 */
export function formatCanonicalUTC(date) {
    return date.toISOString().replace(/\.\d{3}Z$/, (m) => m);
}
/** 规范 UTC 毫秒格式；拒绝允许宽松解析但不规范的本地损坏时间字符串。 */
const CANONICAL_TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
/**
 * 计算事件发生时的北京日期，不把补传日当成活跃日。
 * @param timestamp 规范 UTC 时间。
 * @returns `YYYY-MM-DD`；解析失败返回空字符串。
 */
export function beijingDate(timestamp) {
    const milliseconds = Date.parse(timestamp);
    if (!Number.isFinite(milliseconds))
        return "";
    // 用 Intl 取 Asia/Shanghai 日期，避免手写 UTC+8 偏移在历史时区上出错。
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(milliseconds));
    const year = parts.find((p) => p.type === "year")?.value ?? "";
    const month = parts.find((p) => p.type === "month")?.value ?? "";
    const day = parts.find((p) => p.type === "day")?.value ?? "";
    return `${year}-${month}-${day}`;
}
/** 校验事件形状：磁盘也属于不可信输入。 */
export function isValidEvent(event) {
    if (!event || typeof event !== "object")
        return false;
    const { device_id, client_info, event_id, occurred_at } = event;
    if (typeof device_id !== "string" || device_id.length < 8 || device_id.length > 128)
        return false;
    if (typeof event_id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(event_id))
        return false;
    if (typeof occurred_at !== "string" || !CANONICAL_TIMESTAMP.test(occurred_at))
        return false;
    if (Date.parse(occurred_at) !== Date.parse(new Date(occurred_at).toISOString()))
        return false;
    if (client_info !== undefined) {
        if (!client_info || typeof client_info !== "object" || Array.isArray(client_info))
            return false;
        for (const [key, value] of Object.entries(client_info)) {
            if (!CLIENT_INFO_FIELD_SET.has(key))
                return false;
            if (typeof value !== "string" || value.length === 0 || value.length > 64)
                return false;
        }
    }
    return true;
}
const CLIENT_INFO_FIELD_SET = new Set([
    "platform", "os_version", "app_version", "build_number", "device_model", "device_family", "architecture", "network_type", "tunnel_hint"
]);
/** 解析服务端 ACK；形状不对返回 null。 */
function parseAcknowledgement(data) {
    try {
        const parsed = JSON.parse(data.toString("utf8"));
        if (!parsed || typeof parsed !== "object")
            return null;
        const object = parsed;
        if (typeof object.eventId !== "string" || typeof object.counted !== "boolean" || typeof object.date !== "string")
            return null;
        return { eventId: object.eventId, counted: object.counted, date: object.date };
    }
    catch {
        return null;
    }
}
/** 按键排序序列化，保证同一事件每次重试产生相同明文字节。 */
function sortKeys(value) {
    if (Array.isArray(value))
        return value.map(sortKeys);
    if (value && typeof value === "object") {
        const sorted = {};
        for (const key of Object.keys(value).sort()) {
            sorted[key] = sortKeys(value[key]);
        }
        return sorted;
    }
    return value;
}
/** 解码并校验账本；损坏返回 null。 */
function decodeLedger(data, scope) {
    try {
        const parsed = JSON.parse(data.toString("utf8"));
        if (!parsed || typeof parsed !== "object")
            return null;
        const ledger = parsed;
        if (ledger.version !== 1 || ledger.scope !== scope || !Array.isArray(ledger.records))
            return null;
        if (ledger.records.length > MAX_LOGIN_EVENTS)
            return null;
        if (!ledger.records.every((r) => r && typeof r.blocked === "boolean" && isValidEvent(r.event)))
            return null;
        const ids = new Set(ledger.records.map((r) => r.event.event_id));
        if (ids.size !== ledger.records.length)
            return null;
        if (ledger.cooldownUntil !== undefined && (typeof ledger.cooldownUntil !== "string" || !Number.isFinite(Date.parse(ledger.cooldownUntil))))
            return null;
        return ledger;
    }
    catch {
        return null;
    }
}
