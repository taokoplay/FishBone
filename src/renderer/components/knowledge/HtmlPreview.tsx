import { useState } from 'react'

/**
 * HTML 网页预览：用 sandbox iframe 渲染 Vault 里的页面。
 * - 脚本、表单、弹窗、顶层跳转都被 sandbox / CSP 禁用
 * - 相对 CSS / 图片 / 字体通过 fishbone-preview:// 按 Vault 目录解析
 */
export function HtmlPreview({ url, path, error }: { url: string; path: string; error: string }) {
  const [reloadKey, setReloadKey] = useState(0)

  return (
    <div className="kb-page">
      <div className="kb-page-bar">
        <span className="kb-page-label">网页预览</span>
        <span className="kb-page-hint" title="脚本已禁用；相对资源按当前 Vault 目录解析">脚本已禁用</span>
        <button
          type="button"
          className="kb-page-reload"
          onClick={() => setReloadKey((key) => key + 1)}
        >刷新</button>
      </div>

      {error ? (
        <div className="kb-page-empty kb-page-error">{error}</div>
      ) : url ? (
        <iframe
          key={reloadKey}
          className="kb-page-frame"
          src={url}
          sandbox=""
          referrerPolicy="no-referrer"
          title={`${path} 网页预览`}
        />
      ) : (
        <div className="kb-page-empty">正在加载网页…</div>
      )}
    </div>
  )
}
