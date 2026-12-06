import { useId } from 'react'
import { extensionOfPath } from '../../../shared/file-types'

// MD.svg 的纸张和标牌轮廓。原图字母的位置留给当前文件的扩展名。
const outline = `M354.40128 0c-87.04 0-157.44 70.55872-157.44 157.59872v275.68128H78.72c-21.6576 0-39.36256 17.69984-39.36256 39.36256v236.31872c0 21.6576 17.69984 39.35744 39.36256 39.35744h118.24128v118.08256c0 87.04 70.4 157.59872 157.44 157.59872h472.63744c87.04 0 157.59872-70.55872 157.59872-157.59872V315.0336c0-41.74848-38.9888-81.93024-107.52-149.27872l-29.11744-29.12256L818.87744 107.52C751.5392 38.9888 711.39328 0 669.59872 0H354.4064z
m0 78.72h287.20128c28.35456 7.0912 27.99616 42.1376 27.99616 76.8v120.16128c0 21.6576 17.69984 39.35744 39.36256 39.35744h118.07744c39.38816 0 78.87872-0.0256 78.87872 39.36256v512c0 43.32032-35.55328 78.87872-78.87872 78.87872H354.4064c-43.32544 0-78.72-35.5584-78.72-78.87872v-118.08256h393.91744c21.66272 0 39.36256-17.69472 39.36256-39.35744V472.64256c0-21.66272-17.69984-39.36256-39.36256-39.36256H275.68128V157.59872c0-43.32032 35.39456-78.87872 78.72-78.87872z`

export function FileFormatIcon({ path }: { path: string }) {
  const maskId = useId()
  const format = extensionOfPath(path).slice(1).toUpperCase() || 'FILE'

  return (
    <svg width="24" height="24" viewBox="0 0 1024 1024" fill="currentColor" aria-hidden="true" focusable="false">
      <title>{format}</title>
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024" style={{ forcedColorAdjust: 'none' }}>
          <rect width="1024" height="1024" fill="white" />
          <text x="374" y="707" textAnchor="middle" fill="black" fontFamily="system-ui, sans-serif" fontSize="320" fontWeight="700"
            textLength={format.length > 2 ? 590 : undefined} lengthAdjust="spacingAndGlyphs">{format}</text>
        </mask>
      </defs>
      <path d={outline} mask={`url(#${maskId})`} />
    </svg>
  )
}
