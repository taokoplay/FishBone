
/** 知识库相关的 SVG 图标（保持与既有视觉一致，统一在此维护） */

/**
 * 禁止 MCP 读取：划掉的眼睛（用户提供的图标）。
 * 尺寸按高度传入：树 10px / 菜单 11px / 设置页 10px；宽度按原图比例自适应。
 */
export const denyReadGlyph = (size = 14) => (
  <svg
    width={(size * 111.0) / 88.441}
    height={size}
    viewBox="0 0 111 88.441"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
      <path transform="matrix(1 0 0 1 0 7.703)" d="M34.563 6.465C41.03 3.863 48.099 2.237 55.492 2.237L55.492 2.237C86.019 2.237 111 29.931 111 39.565C111 44.745 103.778 55.146 92.355 63.656L86.643 58.004C96.612 50.964 102.937 42.559 102.937 39.565C102.937 34.063 81.58 10.292 55.5 10.292C50.4 10.292 45.481 11.2 40.867 12.703L40.867 12.703L34.563 6.465ZM0 39.565C0 34.207 7.74 23.248 19.866 14.583L25.606 20.262C14.918 27.463 8.063 36.447 8.063 39.565C8.063 45.067 29.404 68.838 55.492 68.838L55.5 68.838C61.189 68.838 66.654 67.707 71.721 65.881L77.942 72.035C71.069 75.002 63.47 76.893 55.492 76.893C24.973 76.893 0 52.226 0 39.565ZM55.493 18.883C60.98 18.87 66.25 21.044 70.133 24.926C74.016 28.808 76.193 34.076 76.182 39.567C76.187 41.945 75.78 44.283 75.002 46.484L68.127 39.68C68.127 39.643 68.127 39.607 68.127 39.57C68.141 36.208 66.814 32.989 64.442 30.62C62.07 28.251 58.85 26.928 55.497 26.946L55.492 26.946C55.415 26.946 55.338 26.947 55.261 26.948L55.261 26.948L48.38 20.138C50.637 19.313 53.043 18.88 55.493 18.883ZM34.826 39.563C34.82 36.635 35.438 33.769 36.605 31.142L43.039 37.508C42.93 38.182 42.873 38.874 42.873 39.581C42.873 46.601 48.48 52.192 55.5 52.192C56.242 52.195 56.977 52.134 57.698 52.009L64.132 58.374C61.446 59.603 58.502 60.254 55.491 60.247C50.006 60.253 44.743 58.075 40.866 54.195C36.988 50.314 34.815 45.049 34.826 39.563Z" fill="currentColor" fillRule="evenodd" />
      <path transform="matrix(1 0 0 1 9.863 0)" d="M7.159 0L88.446 80.736L81.298 88.441L0 7.711L7.148 0.005L7.159 0Z" fill="currentColor" />
  </svg>
)

/**
 * 禁止 MCP 写入：划掉的铅笔（用户提供的图标）。
 * 尺寸按高度传入：树 10px / 菜单 11px / 设置页 10px；宽度按原图比例自适应。
 */
export const denyWriteGlyph = (size = 14) => (
  <svg
    width={(size * 103.599) / 104.433}
    height={size}
    viewBox="0 0 103.599 104.433"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
      <path transform="matrix(1 0 0 1 0 0)" d="M25.119 41.837L32.583 49.227L10.507 71.618L10.507 93.92L32.809 93.92L54.991 71.413L62.47 78.809L38.707 102.898C37.889 103.715 36.825 104.24 35.679 104.391L34.991 104.433L5.256 104.433C2.589 104.435 0.344 102.44 0.032 99.792L0 99.177L0 69.448C0 68.292 0.38 67.169 1.083 66.252L1.54 65.726L25.119 41.837ZM13.624 8.123L94.912 88.859L87.763 96.564L6.465 15.834L13.614 8.128L13.624 8.123ZM71.832 1.101L72.326 1.537L102.06 31.272C103.933 33.144 104.12 36.117 102.496 38.21L102.06 38.704L77.23 63.855L69.75 56.444L90.906 34.982L68.609 12.686L47.338 34.262L39.874 26.877L64.893 1.542C66.765 -0.332 69.738 -0.521 71.832 1.101Z" fill="currentColor" />
  </svg>
)

/** 文档导航：带缩进层级的列表 */
export const outlineGlyph = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 6h11M9 12h11M9 18h11" />
    <path d="M4 6h.01M6.5 12h.01M4 18h.01" />
  </svg>
)

/** 导航卡片右上角的收起箭头 */
export const collapseUpGlyph = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="m6 15 6-6 6 6" />
  </svg>
)

/** 清除访问限制：回转箭头 */
export const resetSmall = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20 12a8 8 0 1 1-2.4-5.7" /><path d="M20 4v5h-5" />
  </svg>
)

/** 复制给 Agent：机器人 */
export const agentGlyph = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 4h8a2 2 0 0 1 2 2v4H4V6a2 2 0 0 1 2-2z" />
    <path d="M15 10h2a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h2" />
    <path d="M9 16v1M14 16v1M9 7v1M14 7v1" />
  </svg>
)

export const vaultGlyph = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <path d="M12 3.2 19.5 7v10L12 20.8 4.5 17V7z" />
    <path d="M12 3.2 12 12m0 0 7.5-5M12 12 4.5 7" />
  </svg>
)

/** 在 Obsidian 打开：与选择器里的 Vault 图标同款 */
export const obsidianGlyph = vaultGlyph

/** 复制路径 */
export const copyPathGlyph = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h8" />
  </svg>
)

export const docSmall = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" />
  </svg>
)

export const folderSmall = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z" />
  </svg>
)

/** 可预览的纯文本（YAML / JSON 等）：文档轮廓 + 两行内容 */
export const textGlyph = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /><path d="M9.5 12h5M9.5 15.5h3.5" />
  </svg>
)

export const imageGlyph = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <rect x="3" y="4.5" width="18" height="15" rx="2.5" /><circle cx="8.5" cy="9.5" r="1.4" /><path d="m4 17 5-5 4 4 3-3 4 4" />
  </svg>
)

export const videoGlyph = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <rect x="3" y="5.5" width="13" height="13" rx="2.5" /><path d="m16 10 5-3v10l-5-3z" />
  </svg>
)

export const fileGlyph = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" />
  </svg>
)

export const trashGlyph = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" />
  </svg>
)

export const plusGlyph = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <path d="M12 5.5v13M5.5 12h13" />
  </svg>
)

export const folderGlyph = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z" />
  </svg>
)

/* 上下双箭头：路径包围盒是 x 8–16 / y 5–19，viewBox 收紧到 6 3 12 18，
   让箭头填满 14px 盒子；否则图标盒子有一半是空白，和文字的间距看起来被吃掉 */
export const chevronGlyph = (
  <svg width="14" height="14" viewBox="6 3 12 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="m8 9 4-4 4 4M8 15l4 4 4-4" />
  </svg>
)
