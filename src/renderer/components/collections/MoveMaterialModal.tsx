import { useMemo, useState } from 'react'
import { folderSmall } from '../knowledge/icons'
import { FolderOption } from '../knowledge/TreeView'
import { Modal } from '../Modal'
import { assetError, assetsMessages as t } from '../../messages/assets'
import { toast } from '../common/Toast'
import type { MaterialFolder } from '../../../shared/models'
import { folderTree } from './MaterialFolderTree'
import { emitMaterialsChanged } from './useMaterialLibrary'

/** 右键「移动到」：不依赖拖拽，把素材移到任意目录（含根目录）。 */
export function MoveMaterialModal({ materialIds, currentFolderId, folders, onClose, onMoved }: {
  /** 多选时批量移动；单选沿用单条更新 */
  materialIds: string[]
  currentFolderId: string | null
  folders: MaterialFolder[]
  onClose: () => void
  /** 移动成功后回调，父层借此清空多选 */
  onMoved?: () => void
}) {
  const [target, setTarget] = useState<string>(currentFolderId ?? '')
  const [busy, setBusy] = useState(false)
  const tree = useMemo(() => folderTree(folders), [folders])
  const unchanged = materialIds.length === 1 && (target || null) === currentFolderId
  const submit = async () => {
    if (busy || unchanged) return
    setBusy(true)
    try {
      const next = target || null
      if (materialIds.length === 1) {
        const updated = await window.desktopApi?.materials.update(materialIds[0], { folderId: next })
        if (!updated) return toast(t('moveAssetFailed'))
      } else {
        const result = await window.desktopApi?.materials.moveMany(materialIds, next)
        if (!result?.moved) return toast(t('moveAssetFailed'))
        toast(t('movedCount', { count: result.moved }))
      }
      emitMaterialsChanged()
      onMoved?.()
      onClose()
    } catch (error) {
      toast(assetError(error, t('moveAssetFailed')))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      title={t('moveTo')}
      onClose={() => { if (!busy) onClose() }}
      closable={!busy}
      width={460}
      footer={<>
        <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>{t('cancel')}</button>
        <button type="button" className="btn-primary" disabled={busy || unchanged} onClick={() => void submit()}>{t('moveHere')}</button>
      </>}
    >
      <div className="field">
        <span>{t('targetFolder')}</span>
        <div className="kb-dir-picker">
          <button type="button" className={`kb-dir-option${target === '' ? ' active' : ''}`} disabled={busy} onClick={() => setTarget('')}>
            <span className="kb-dir-option-icon">{folderSmall}</span>{t('rootFolder')}
          </button>
          {tree.dirs.map((item) => (
            <FolderOption key={item.path} node={item} depth={1} selected={target} onSelect={(id) => { if (!busy) setTarget(id) }} />
          ))}
        </div>
      </div>
    </Modal>
  )
}
