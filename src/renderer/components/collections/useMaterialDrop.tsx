import { useState, type DragEvent } from 'react'
import { assetError, assetsMessages as t } from '../../messages/assets'
import { toast } from '../common/Toast'
import { emitMaterialsChanged } from './useMaterialLibrary'

export const MATERIAL_DND_MIME = 'application/x-fishbone-material'

export const isFileDrag = (event: DragEvent) => event.dataTransfer.types.includes('Files')
  && !event.dataTransfer.types.includes(MATERIAL_DND_MIME)

/** 统一处理选择器和拖入。空目录没有新增文件，也需要刷新目录树。 */
export async function importMaterials(folderId: string | null, source: 'assets' | 'files' | 'folder' | FileList) {
  const api = window.desktopApi
  if (!api) return toast(t('importFailed'))
  try {
    let result
    if (typeof source !== 'string') {
      const paths: string[] = []
      for (const file of source) {
        const path = api.file.pathFor(file)
        if (!path) return toast(t('dropPathFailed'))
        paths.push(path)
      }
      if (!paths.length) return toast(t('dropPathFailed'))
      result = await api.materials.importPaths(paths, undefined, folderId)
    } else if (source === 'assets') {
      result = await api.materials.pickImport(undefined, folderId)
    } else {
      result = await api.materials.pickImportInto(source === 'folder', folderId)
    }
    if (!result?.ok) return toast(t('importFailed'))
    const { added, folders = 0, skipped } = result
    if (added.length || folders) {
      emitMaterialsChanged()
      const key = !folders ? 'importSummary' : added.length ? 'importTreeSummary' : 'importFoldersSummary'
      toast(t(key, { count: added.length || folders, folders, skipped: skipped.length ? t('skippedCount', { count: skipped.length }) : '' }))
    } else if (skipped.length) {
      const names = skipped.slice(0, 3).map(({ name, reason }) => reason ? `${name} (${assetError(reason, reason)})` : name)
      toast(t('skippedFiles', { names: names.join(', ') + (skipped.length > names.length ? '…' : '') }))
    } else if (typeof source !== 'string') {
      // 文件选择器取消也会返回空结果，不需要提示。
      toast(t('nothingToImport'))
    }
  } catch (error) {
    toast(assetError(error, t('importFailed')))
  }
}

/** 侧栏、网格和列表的文件夹使用相同的落点规则。null 为根目录，undefined 表示未悬停。 */
export function useMaterialDrop() {
  const [dropFolderId, setDropFolderId] = useState<string | null>()

  const handleFolderDragOver = (id: string | null, event: DragEvent<HTMLButtonElement>) => {
    if (!isFileDrag(event) && !event.dataTransfer.types.includes(MATERIAL_DND_MIME)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = isFileDrag(event) ? 'copy' : 'move'
    setDropFolderId(id)
  }

  const handleFolderDragLeave = (id: string | null, event: DragEvent<HTMLButtonElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
    if (dropFolderId === id) setDropFolderId(undefined)
  }

  const handleFolderDrop = async (id: string | null, event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    setDropFolderId(undefined)
    if (isFileDrag(event)) return importMaterials(id, event.dataTransfer.files)
    const materialId = event.dataTransfer.getData(MATERIAL_DND_MIME)
    if (!materialId) return
    try {
      const updated = await window.desktopApi?.materials.update(materialId, { folderId: id })
      if (!updated) return toast(t('moveAssetFailed'))
      emitMaterialsChanged()
    } catch (error) {
      toast(assetError(error, t('moveAssetFailed')))
    }
  }

  return { dropFolderId, handleFolderDragOver, handleFolderDragLeave, handleFolderDrop }
}
