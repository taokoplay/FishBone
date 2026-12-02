/** 知识库文本/源码预览的读取与渲染上限 */

/** 超过该大小不读取正文：避免把超大文件整段送进渲染层 */
export const TEXT_PREVIEW_MAX_BYTES = 2 * 1024 * 1024

/** 单次最多渲染的行数；超出部分提示用默认应用打开 */
export const TEXT_PREVIEW_MAX_LINES = 3000

/** 超长单行（压缩后的 bundle 等）不再拆 token，避免一次生成上万个 span */
export const MAX_HIGHLIGHT_LINE_CHARS = 16000
