import type { ClientInfo } from "./device.js";
/**
 * 登录事件可靠性层。
 *
 * 每次 `reportLogin()` 先把事件持久化到本地账本，再有限重试发送；服务端用 `event_id`
 * 幂等去重，所以重传不会重复计数。只有收到精确匹配的 ACK（eventId + 北京日期）
 * 才把事件从账本删除。
 *
 * 账本是不可信输入：恢复前校验版本、作用域、长度、时间形状与去重。
 */
export declare const LOGIN_EVENT_PATH = "/api/open/v2/stats/login-event";
/** 单个作用域最多保留的事件数；限制长期离线与错误调用的本地成本。 */
export declare const MAX_LOGIN_EVENTS = 128;
/** blocked 事件最多保留数；只用于诊断，不阻塞新登录。 */
export declare const MAX_BLOCKED_EVENTS = 32;
/** 账本文件硬上限。 */
export declare const MAX_LOGIN_LEDGER_BYTES: number;
/** 一次登录事件的固定身份与发生时快照。 */
export type LoginEvent = {
    device_id: string;
    client_info?: ClientInfo;
    event_id: string;
    /** 规范 UTC 毫秒时间：`YYYY-MM-DDTHH:mm:ss.sssZ`。 */
    occurred_at: string;
};
/** 服务端绑定事件的确认。 */
export type LoginAcknowledgement = {
    eventId: string;
    counted: boolean;
    date: string;
};
/** 登录回执（公开给业务）。 */
export type LoginReceipt = {
    /** 是否该设备当天的第一次登录（后续上报为 false，但仍然计数）。 */
    counted: boolean;
    /** 归属日期，北京时间 `YYYY-MM-DD`。 */
    date: string;
};
/** 本地队列状态，不访问网络；pendingCount 包含 blocked 但尚未确认的事件。 */
export type LoginStatus = {
    pendingCount: number;
    blockedCount: number;
    cooldownUntil?: string;
};
/** 发送函数：由 SessionManager 提供，返回解密后的响应字节。 */
export type LoginSender = (payload: Buffer) => Promise<Buffer>;
/** 可注入的持久化接口；默认实现写宿主数据目录。 */
export interface LoginPersistence {
    read(): Buffer | null;
    write(data: Buffer): void;
}
/** 基于文件的原子持久化：临时文件 + rename，保证不会读到半截内容。 */
export declare class FileLoginPersistence implements LoginPersistence {
    private readonly file;
    constructor(file: string);
    read(): Buffer | null;
    write(data: Buffer): void;
}
/** 测试用内存持久化。 */
export declare class MemoryLoginPersistence implements LoginPersistence {
    private data;
    readonly writes: Buffer[];
    read(): Buffer | null;
    write(data: Buffer): void;
}
/**
 * 单作用域登录事件协调器：所有网络等待后再校验 generation，清除后迟到 ACK 不可写回。
 */
export declare class LoginCoordinator {
    private readonly persistence;
    private readonly scope;
    private readonly now;
    private readonly sleep;
    private ledger;
    private generation;
    private suspended;
    private busy;
    private waiters;
    /**
     * @param persistence 持久化实现。
     * @param scope 作用域键（baseURL + clientId + 存储域）。
     * @param now 可注入的时钟，仅测试使用。
     * @param sleep 可注入的休眠，仅测试使用。
     */
    constructor(persistence: LoginPersistence, scope: string, now?: () => number, sleep?: (ms: number) => Promise<void>);
    /** 当前代际；清理后旧代际的调用会被拒绝。 */
    epoch(): number;
    /**
     * 把事件加入队列；必须先落盘，容量满或存储故障时不发送未持久化事件。
     * @param event 待入队事件。
     * @param expectedGeneration 调用开始时捕获的代际。
     */
    enqueue(event: LoginEvent, expectedGeneration?: number): void;
    /**
     * 发送单个事件；只有收到精确 ACK 并完成本地清理后才返回。
     * @param eventId 事件 ID。
     * @param sender 发送函数。
     * @param expectedGeneration 调用开始时捕获的代际。
     * @returns 登录回执。
     */
    deliver(eventId: string, sender: LoginSender, expectedGeneration?: number): Promise<LoginReceipt>;
    /**
     * 补传已存在事件，不创建新事件；每轮最多 16 条且共享 60 秒预算。
     * @param sender 发送函数。
     * @param expectedGeneration 调用开始时捕获的代际。
     * @returns 已确认并完成本地清理的事件数。
     */
    flush(sender: LoginSender, expectedGeneration?: number): Promise<number>;
    /** 查询本地队列状态，不触发网络。 */
    status(): LoginStatus;
    /** 清空本作用域待发事件；不删除服务端已接收记录。 */
    clear(): void;
    /** 发送单条记录的包装：按 event_id 查找并委托 sendEvent。 */
    private sendRecord;
    /** 真正的发送循环：最多 3 次尝试，指数退避，精确 ACK 后提交。 */
    private sendEvent;
    private markBlocked;
    private check;
    private commit;
    /** FIFO 所有权：等待也有硬截止，不长期挂起调用方。 */
    private acquire;
    /** 把所有权交给下一个等待者（busy 保持 true），没有等待项才标记空闲。 */
    private release;
}
/**
 * 创建新的登录事件。
 * @param deviceId 设备标识。
 * @param clientInfo 发生时的设备信息快照。
 * @returns 新事件。
 */
export declare function createLoginEvent(deviceId: string, clientInfo?: ClientInfo): LoginEvent;
/**
 * 格式化为服务端要求的规范 UTC 毫秒时间。
 * @param date 任意日期。
 * @returns `YYYY-MM-DDTHH:mm:ss.sssZ`。
 */
export declare function formatCanonicalUTC(date: Date): string;
/**
 * 计算事件发生时的北京日期，不把补传日当成活跃日。
 * @param timestamp 规范 UTC 时间。
 * @returns `YYYY-MM-DD`；解析失败返回空字符串。
 */
export declare function beijingDate(timestamp: string): string;
/** 校验事件形状：磁盘也属于不可信输入。 */
export declare function isValidEvent(event: LoginEvent): boolean;
