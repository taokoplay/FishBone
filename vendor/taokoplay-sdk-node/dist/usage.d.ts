import type { ClientInfo } from "./device.js";
export type UsageStartReason = "coldStart" | "foreground" | "trackingEnabled";
type Sender = (body: Buffer, maySend: () => boolean) => Promise<Buffer>;
/** A single desktop host explicitly drives foreground sessions. Latest durable revisions win on retry. */
export declare class UsageReports {
    private readonly file;
    private readonly deviceId;
    private readonly info;
    private readonly version;
    private readonly wall;
    private readonly mono;
    private ledger;
    private active;
    private acknowledgedOpen;
    private pending;
    private generation;
    constructor(file: string, deviceId: () => string, info: () => ClientInfo, version: string, wall?: () => number, mono?: () => number);
    begin(reason: UsageStartReason): void;
    checkpoint(): void;
    end(): void;
    clear(): void;
    flush(send: Sender): Promise<number>;
    private update;
    private load;
    private commit;
    private deliver;
}
export {};
