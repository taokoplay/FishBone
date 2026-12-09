/**
 * 设计类视图的跨条目搜索（OpenAPI 接口 / DBML 表）：
 * 面板只负责输入框与序号，命中计算、切条目与高亮都交给视图——
 * 这两类视图一次只渲染一个条目，DOM 里搜不到其他接口的参数或别的表的字段。
 */
export interface PagePreviewFind {
  query: string
  /** 当前命中序号（0 起） */
  index: number
  /** 命中条目数变化时回报（关闭查询或卸载时回报 0） */
  onMatchCount: (count: number) => void
}

/** page 预览组件的统一入参：源码文本与二进制文件都走同一套壳 */
export interface PagePreviewProps {
  path: string
  content: string
  /** fishbone-preview:// URL；二进制文档预览用 fetch 取字节 */
  url: string
  /** 预览 URL 生成失败时的错误；组件自身的解析错误在内部处理 */
  error: string
  /** 设计类视图（DBML / OpenAPI）解析失败时，请求面板切到源码 */
  onShowSource?: () => void
  /**
   * 视图当前是否在前台。DBML 在源码视图下仍保持挂载（只是隐藏），
   * 避免来回切换时重挂载丢状态；传 false 时视图收起只属于可视视图的控件。
   */
  active?: boolean
  /**
   * 设计类视图的二级视图（目前只有 DBML 用：structure / er）。
   * 切换按钮由面板放进视图工具条，视图只消费当前值；不传时视图用自己的本地状态。
   */
  designView?: string
  onDesignViewChange?: (view: string) => void
  /** 受控的当前库（目前只有 DBML 用）：面板拿它在源码视图里定位到该库的段落 */
  schemaName?: string | null
  onSchemaNameChange?: (name: string) => void
  /** 头部留给视图内上下文选择器的挂载点（目前只有 DBML 的库选择器用） */
  headerSlot?: HTMLElement | null
  /** 头部留给视图内动作按钮的挂载点（目前只有 DBML 的表导航开关用） */
  actionSlot?: HTMLElement | null
  /** 面板的文档内查找：传了就把跨条目搜索交给视图自己做 */
  find?: PagePreviewFind
}
