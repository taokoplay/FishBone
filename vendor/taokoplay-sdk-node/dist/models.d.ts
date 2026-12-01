/**
 * 开放接口的业务模型。
 *
 * 字段与服务端 `openapi.yaml` 逐字对齐；模型里没有的东西（例如 `publicToken`）
 * 业务代码就不可能误用。
 */
/** 文章摘要（列表项）；列表一律没有正文。 */
export type ArticleSummary = {
    id: string;
    /** 始终是 Client ID 绑定的产品，客户端无法指定。 */
    productId: string;
    slug: string;
    title: string;
    summary: string;
    /** 相对路径，需要拼 `baseURL` 才能加载。 */
    coverImage?: string;
    category: string;
    tags: string[];
    status: string;
    seoTitle?: string;
    seoDescription?: string;
    /** ISO 8601；历史异常数据可能为 null。 */
    publishedAt?: string | null;
    createdAt: string;
    updatedAt: string;
};
/** 文章详情；比列表项多一个 `contentHtml`（服务端白名单清洗后的富文本）。 */
export type ArticleDetail = ArticleSummary & {
    contentHtml: string;
};
/** 分页信息。 */
export type Pagination = {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
};
/** 文章列表响应。 */
export type ArticlePage = {
    list: ArticleSummary[];
    pagination: Pagination;
};
/** 产品形态筛选；原始值与后端产品 type 字段逐字一致。 */
export type ProductType = "App" | "Client" | "Tool" | "Website" | "Service";
/** 支持平台筛选；后端只匹配该平台已可用或公测（available/beta）的产品。 */
export type ProductPlatform = "iOS" | "Android" | "macOS" | "Windows" | "Linux" | "Web";
/** 「我的其它产品」列表里的一项（用于自家产品互推）。 */
export type OtherProduct = {
    slug: string;
    name: string;
    summary: string;
    /** 图标绝对地址；产品没上传图标时为 null。 */
    iconUrl: string | null;
    /** 图标短字段名；与 iconUrl 相同。 */
    icon: string | null;
    /** App Store 下载地址；保留给旧版业务代码兼容使用。 */
    appStoreUrl: string;
    /** 统一下载入口；当前与 appStoreUrl 相同。 */
    downloadUrl: string;
    status: string;
};
/** 「我的其它产品」响应。 */
export type OtherProductsPage = {
    list: OtherProduct[];
    total: number;
};
/** 留言提交回执；状态固定为 `pending`（待后台审核）。 */
export type MessageReceipt = {
    id: string;
    status: string;
    productId: string;
    productSlug: string;
};
