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
}
