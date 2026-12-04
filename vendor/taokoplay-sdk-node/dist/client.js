import { TaokoPlayConfiguration, SDKLogger } from "./config.js";
import { SessionManager } from "./session.js";
import { FetchTransport } from "./transport.js";
import { TaokoPlayError } from "./errors.js";
import { collectClientInfo, DeviceIdentifier } from "./device.js";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { UsageReports } from "./usage.js";
import { FileLoginPersistence, LoginCoordinator, createLoginEvent } from "./login.js";
/** SDK 发行版本；与服务端无关，单独演进。 */
export const SDK_VERSION = "0.2.0";
/** 当前 SDK 的平台标识，会随 `client_info` 上报。 */
export const SDK_PLATFORM = "electron";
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
export class TaokoPlayClient {
    configuration;
    session;
    logger;
    deviceIdentifier;
    appVersion;
    loginPersistence;
    loginCoordinator = null;
    loginScope;
    usage;
    /**
     * @param options appKey 必填；`storageDirectory` 必填（登录账本与设备身份存在这里）。
     */
    constructor(options) {
        const { transport, storageDirectory, productName, appVersion, loginPersistence, ...configOptions } = options;
        if (!storageDirectory)
            throw new TaokoPlayError("invalid_configuration", "storageDirectory 不能为空");
        this.configuration = new TaokoPlayConfiguration(options.appKey, options.baseURL, configOptions);
        this.logger = new SDKLogger(this.configuration.logLevel, this.configuration.logHandler);
        this.session = new SessionManager(this.configuration, transport ?? new FetchTransport(), this.logger);
        const product = productName ?? this.configuration.clientId;
        this.deviceIdentifier = new DeviceIdentifier(storageDirectory, product);
        this.appVersion = appVersion;
        this.loginPersistence = loginPersistence ?? new FileLoginPersistence(`${storageDirectory}/taokoplay/${safeName(product)}.login.json`);
        this.loginScope = `${this.configuration.fingerprint()}|login-events-v1`;
        const usageScope = createHash("sha256").update(this.configuration.fingerprint()).digest("hex").slice(0, 24);
        this.usage = new UsageReports(join(storageDirectory, "taokoplay", `${safeName(product)}.${usageScope}.usage.json`), () => this.deviceId(), () => this.configuration.attachesDeviceInfo ? this.clientInfo() : {}, SDK_VERSION);
    }
    /** 丢弃当前会话，下次调用会重新握手。用于强制换密钥或排障。 */
    discardSession() {
        this.session.discardSession();
    }
    /** 读取当前产品的已发布文章列表。 */
    async articles(params = {}) {
        const page = params.page ?? 1;
        const pageSize = params.pageSize ?? 20;
        if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
            throw new TaokoPlayError("invalid_configuration", "页码必须为正整数，pageSize 必须在 1...100 内");
        }
        const body = Buffer.from(JSON.stringify({
            page,
            pageSize,
            ...(params.category ? { category: params.category } : {}),
            ...(params.tag ? { tag: params.tag } : {})
        }), "utf8");
        return this.send("/api/open/v2/articles", body, "文章列表");
    }
    /** 读取当前产品的一篇已发布文章（含 `contentHtml`）。 */
    async article(slug) {
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 100) {
            throw new TaokoPlayError("invalid_configuration", "slug 仅允许 1...100 个小写字母、数字及单个分隔连字符");
        }
        return this.send(`/api/open/v2/articles/${slug}`, Buffer.from("{}"), "文章详情");
    }
    /**
     * 读取同一站点下除当前产品之外的可下载产品（自家产品互推）。
     * 同一维度内取并集，两种维度之间取交集；空数组表示不限。
     */
    async otherProducts(params = {}) {
        const body = Buffer.from(JSON.stringify({
            ...(params.types?.length ? { types: params.types } : {}),
            ...(params.platforms?.length ? { platforms: params.platforms } : {})
        }), "utf8");
        return this.send("/api/open/v2/products", body, "其它产品");
    }
    /**
     * 提交一条留言；状态固定进入后台待审核。
     * 设备与版本信息由 SDK 自动附带，调用方不需要（也不应该）传设备字段。
     */
    async submitMessage(params) {
        const clientInfo = this.configuration.attachesDeviceInfo ? this.clientInfo() : undefined;
        const body = Buffer.from(JSON.stringify({
            author_name: params.authorName,
            ...(params.authorEmail ? { author_email: params.authorEmail } : {}),
            content: params.content,
            ...(clientInfo ? { client_info: clientInfo } : {})
        }), "utf8");
        return this.send("/api/open/v2/messages", body, "留言提交");
    }
    /**
     * 提交一次登录事件：先持久化，SDK 有限重试；临时失败仍抛错但保留待发事件。
     * App 决定业务触发时机；每次调用是新事件，内部重传不重复增加服务端次数。
     * 成功仅表示收到精确服务端确认并完成本地清理。
     */
    async reportLogin() {
        const coordinator = this.login();
        const epoch = coordinator.epoch();
        const clientInfo = this.configuration.attachesDeviceInfo ? this.clientInfo() : undefined;
        const event = createLoginEvent(this.deviceIdentifier.current(), clientInfo);
        coordinator.enqueue(event, epoch);
        try {
            return await coordinator.deliver(event.event_id, this.loginSender(), epoch);
        }
        catch (error) {
            // 失败时保留事件；只有明确的协议拒绝才标记 blocked（由协调器内部处理）。
            throw error;
        }
    }
    /** 补传已有登录事件，不创建新事件；供不启用 usage 的宿主在前台恢复时调用。 */
    async flushLoginReports() {
        return this.login().flush(this.loginSender());
    }
    /** 查询本地待发数量与阻塞状态，不触发网络。 */
    loginReportStatus() {
        return this.login().status();
    }
    /** 清理本域待发登录事件；不删除服务端已接收记录。 */
    clearPendingLoginReports() {
        this.login().clear();
    }
    /** Start a foreground session. The host controls when collection is enabled. */
    beginUsageSession(reason) { this.usage.begin(reason); }
    /** Persist foreground time to the current checkpoint without a network request. */
    checkpointUsageSession() { this.usage.checkpoint(); }
    /** Complete the current foreground session and persist it for delivery. */
    endUsageSession() { this.usage.end(); }
    /** Clear the local queue and prevent any late response from restoring it. */
    clearPendingUsageReports() { this.usage.clear(); }
    /** Upload one bounded batch of durable snapshots and return the accepted count. */
    async flushUsageReports() {
        return this.usage.flush((payload, maySend) => this.session.send("/api/open/v2/stats/usage", payload, true, maySend));
    }
    /** 当前设备标识（随机 UUID，不是硬件指纹）。 */
    deviceId() {
        return this.deviceIdentifier.current();
    }
    /** 当前采集到的设备信息快照。 */
    clientInfo() {
        return collectClientInfo(this.appVersion);
    }
    /** 惰性创建登录协调器；初始化不读盘。 */
    login() {
        if (!this.loginCoordinator) {
            this.loginCoordinator = new LoginCoordinator(this.loginPersistence, this.loginScope);
        }
        return this.loginCoordinator;
    }
    /** 登录事件发送函数：走加密会话，保留 5xx 冷却元信息。 */
    loginSender() {
        return (payload) => this.session.send("/api/open/v2/stats/login-event", payload, true);
    }
    /** 加密发送并解码，统一把解码失败包装成协议错误。 */
    async send(path, payload, label) {
        const started = Date.now();
        try {
            const data = await this.session.send(path, payload);
            let parsed;
            try {
                parsed = JSON.parse(data.toString("utf8"));
            }
            catch {
                throw new TaokoPlayError("malformed_response", `${label}响应无法解码`);
            }
            if (!parsed || typeof parsed !== "object")
                throw new TaokoPlayError("malformed_response", `${label}响应不是对象`);
            return parsed;
        }
        catch (error) {
            const failure = error instanceof TaokoPlayError ? error : TaokoPlayError.fromUnknown(error);
            this.logger.error("operationFailed", classifyEndpoint(path), `${label}失败`, failure);
            throw failure;
        }
        finally {
            this.logger.debug("requestCompleted", classifyEndpoint(path), `${label}请求完成`, { durationMs: Date.now() - started });
        }
    }
}
/** 把路径映射成日志里的固定端点分类，不记录完整路径。 */
function classifyEndpoint(path) {
    if (path.includes("articles"))
        return "articles";
    if (path.includes("products"))
        return "products";
    if (path.includes("messages"))
        return "messages";
    if (path.includes("login"))
        return "login";
    if (path.includes("integrity"))
        return "integrity";
    return "session";
}
/** 把产品名变成安全的文件名片段。 */
function safeName(value) {
    return value.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "default";
}
