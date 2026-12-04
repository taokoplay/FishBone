import { type TaokoPlayConfigurationOptions } from "./config.js";
import { type HTTPTransport } from "./transport.js";
import { type AppVersionInfo, type ClientInfo } from "./device.js";
import { type UsageStartReason } from "./usage.js";
import { type LoginReceipt, type LoginStatus, type LoginPersistence } from "./login.js";
import type { ArticleDetail, ArticlePage, MessageReceipt, OtherProductsPage, ProductPlatform, ProductType } from "./models.js";
/** SDK 发行版本；与服务端无关，单独演进。 */
export declare const SDK_VERSION = "0.2.0";
/** 当前 SDK 的平台标识，会随 `client_info` 上报。 */
export declare const SDK_PLATFORM = "electron";
/** `TaokoPlayClient` 构造选项。 */
export type TaokoPlayClientOptions = TaokoPlayConfigurationOptions & {
    /** 后台「开放接口」生成的公开 App Key（Client ID）。 */
    appKey: string;
    /** 服务端地址，默认生产站点。 */
    baseURL?: string;
    /** 自定义传输（例如 Electron `net`）；默认 Node fetch。 */
    transport?: HTTPTransport;
    /** 宿主数据目录；Electron 用 `app.getPath("userData")`。登录事件账本和设备身份存在这里。 */
    storageDirectory: string;
    /** 产品名，用于隔离不同产品的本地存储文件。 */
    productName?: string;
    /** 宿主版本信息；缺省时尝试从 `package.json` 读取。 */
    appVersion?: AppVersionInfo;
    /** 自定义登录账本持久化（仅测试）。 */
    loginPersistence?: LoginPersistence;
};
/**
 * TaokoPlay 开放接口客户端。
 *
 * 设计目标是「业务代码不碰加密、也不碰设备字段」：初始化一次，然后直接 await 调接口。
 * 会话建立、密钥派生、序号管理、会话过期重建，以及 `client_info` / `device_id` 的采集与
 * 持久化都在内部完成。
 *
 * ```ts
 * const client = new TaokoPlayClient({ appKey: "tp_client_xxx", storageDirectory: app.getPath("userData") });
 * const page = await client.articles({ page: 1, pageSize: 20 });
 * await client.submitMessage({ content: "目录层级显示错位", authorName: "鱼骨头" });
 * await client.reportLogin();
 * ```
 */
export declare class TaokoPlayClient {
    private readonly configuration;
    private readonly session;
    private readonly logger;
    private readonly deviceIdentifier;
    private readonly appVersion;
    private readonly loginPersistence;
    private loginCoordinator;
    private loginScope;
    private readonly usage;
    /**
     * @param options appKey 必填；`storageDirectory` 必填（登录账本与设备身份存在这里）。
     */
    constructor(options: TaokoPlayClientOptions);
    /** 丢弃当前会话，下次调用会重新握手。用于强制换密钥或排障。 */
    discardSession(): void;
    /** 读取当前产品的已发布文章列表。 */
    articles(params?: {
        page?: number;
        pageSize?: number;
        category?: string;
        tag?: string;
    }): Promise<ArticlePage>;
    /** 读取当前产品的一篇已发布文章（含 `contentHtml`）。 */
    article(slug: string): Promise<ArticleDetail>;
    /**
     * 读取同一站点下除当前产品之外的可下载产品（自家产品互推）。
     * 同一维度内取并集，两种维度之间取交集；空数组表示不限。
     */
    otherProducts(params?: {
        types?: ProductType[];
        platforms?: ProductPlatform[];
    }): Promise<OtherProductsPage>;
    /**
     * 提交一条留言；状态固定进入后台待审核。
     * 设备与版本信息由 SDK 自动附带，调用方不需要（也不应该）传设备字段。
     */
    submitMessage(params: {
        content: string;
        authorName: string;
        authorEmail?: string;
    }): Promise<MessageReceipt>;
    /**
     * 提交一次登录事件：先持久化，SDK 有限重试；临时失败仍抛错但保留待发事件。
     * App 决定业务触发时机；每次调用是新事件，内部重传不重复增加服务端次数。
     * 成功仅表示收到精确服务端确认并完成本地清理。
     */
    reportLogin(): Promise<LoginReceipt>;
    /** 补传已有登录事件，不创建新事件；供不启用 usage 的宿主在前台恢复时调用。 */
    flushLoginReports(): Promise<number>;
    /** 查询本地待发数量与阻塞状态，不触发网络。 */
    loginReportStatus(): LoginStatus;
    /** 清理本域待发登录事件；不删除服务端已接收记录。 */
    clearPendingLoginReports(): void;
    /** Start a foreground session. The host controls when collection is enabled. */
    beginUsageSession(reason: UsageStartReason): void;
    /** Persist foreground time to the current checkpoint without a network request. */
    checkpointUsageSession(): void;
    /** Complete the current foreground session and persist it for delivery. */
    endUsageSession(): void;
    /** Clear the local queue and prevent any late response from restoring it. */
    clearPendingUsageReports(): void;
    /** Upload one bounded batch of durable snapshots and return the accepted count. */
    flushUsageReports(): Promise<number>;
    /** 当前设备标识（随机 UUID，不是硬件指纹）。 */
    deviceId(): string;
    /** 当前采集到的设备信息快照。 */
    clientInfo(): ClientInfo;
    /** 惰性创建登录协调器；初始化不读盘。 */
    private login;
    /** 登录事件发送函数：走加密会话，保留 5xx 冷却元信息。 */
    private loginSender;
    /** 加密发送并解码，统一把解码失败包装成协议错误。 */
    private send;
}
