/**
 * 服务商 logo：资源来自 models.dev 的 /logos/{provider}.svg，已随应用打包。
 * 这些 SVG 使用 currentColor；通过 CSS mask 着色，浅色 / 深色主题都跟随文字颜色。
 */
export function ProviderLogo({ logo, name, size = 16 }: { logo?: string; name: string; size?: number }) {
  if (!logo) {
    return (
      <span
        className="ai-provider-logo ai-provider-logo-initial"
        style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.56)) }}
        aria-hidden="true"
      >{(name.trim()[0] || '?').toUpperCase()}</span>
    )
  }
  return (
    <span className="ai-provider-logo" style={{ width: size, height: size }} aria-hidden="true">
      <span
        className="ai-provider-logo-mask"
        style={{
          WebkitMaskImage: `url(./provider-logos/${logo}.svg)`,
          maskImage: `url(./provider-logos/${logo}.svg)`,
        }}
      />
    </span>
  )
}
