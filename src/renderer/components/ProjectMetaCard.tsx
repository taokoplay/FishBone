import { useId, useLayoutEffect, useRef } from 'react'
import { IconArrowRight, IconGripVertical, IconListTree, IconPlus, IconTrash } from '@tabler/icons-react'
import { projectsT as t } from '../messages/projects'
import { deviceLabel } from '../i18n'
import { shellT } from '../messages/shell'
import { useLocale } from '../use-locale'
import { APPLE_STORE_LANGUAGES, appleStoreLanguageName } from '../../shared/apple-store-languages'
import {
  projectMetaFieldHint, projectMetaFieldKey, projectMetaFieldLabel,
  projectMetaFieldSpecs, projectMetaFieldStates,
} from '../../shared/project-meta-standard'
import type { ProjectMeta, ProjectType } from '../../shared/models'
import { DEVICE_TYPE_ICONS } from './common/deviceTypeIcons'
import { ComboBox } from './common/Select'
import { useMetaRowDrag, type DragPosition } from './useMetaRowDrag'

export interface MetaRow {
  key: string
  value: string
}

export interface MetaGroup {
  name: string
  rows: MetaRow[]
}

/** 普通资料合为一组，保留首个普通字段的位置，避免回读时总被移到最前。 */
export function metaToGroups(meta?: ProjectMeta): MetaGroup[] {
  const groups: MetaGroup[] = []
  const ungrouped: MetaRow[] = []
  for (const [name, value] of Object.entries(meta ?? {})) {
    if (typeof value === 'string') {
      if (!ungrouped.length) groups.push({ name: '', rows: ungrouped })
      ungrouped.push({ key: name, value })
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      groups.push({
        name,
        rows: Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
          .map(([key, fieldValue]) => ({ key, value: fieldValue })),
      })
    }
  }
  if (!groups.length) groups.push({ name: '', rows: [{ key: '', value: '' }] })
  return groups
}

/** 仅在计算建议时保留空白草稿，保存时仍去掉空值和空组。 */
export function groupsToMeta(groups: MetaGroup[], keepDrafts = false): ProjectMeta {
  const out: ProjectMeta = {}
  for (const group of groups) {
    const name = group.name.trim()
    const fields: Record<string, string> = {}
    for (const row of group.rows) {
      const key = row.key.trim()
      const value = row.value.trim()
      if (!key || (!keepDrafts && !value)) continue
      if (name) fields[key] = value
      else out[key] = value
    }
    if (name && (keepDrafts || Object.keys(fields).length > 0)) out[name] = fields
  }
  return out
}

/** 普通资料推荐项目字段，下载地址等同名组推荐渠道。当前值可以重新选择。 */
export function metaKeyOptions(groups: MetaGroup[], types?: readonly string[]) {
  const specs = projectMetaFieldSpecs(types).sort((a, b) => Number(b.level === 'required') - Number(a.level === 'required'))
  const used = projectMetaFieldStates(groupsToMeta(groups, true), types)
  return (group: MetaGroup, row: MetaRow): { key: string; level?: 'required' | 'suggested' }[] => {
    const groupKey = projectMetaFieldKey(group.name)
    if (groupKey) {
      const rows = specs.find(spec => spec.key === groupKey)?.rows ?? []
      return rows.filter(key => !group.rows.some(other => other !== row && other.key.trim() === key))
        .map(key => ({ key }))
    }
    return specs.filter(spec => spec.key === row.key.trim() || !used.has(spec.key))
  }
}

/** 一个普通字段转成同名分组。原值保留，渠道名留给用户填写，不推断来源。 */
export function groupMetaField(groups: MetaGroup[], index: number): MetaGroup[] {
  const plain = groups.find(group => !group.name.trim())
  const row = plain?.rows[index]
  if (!plain || !row?.key.trim() || groups.some(group => group.name.trim() === row.key.trim())) return groups
  const name = row.key.trim()
  const rows = [{ key: '', value: row.value }, { key: '', value: '' }]
  return groups.flatMap(group => group === plain
    ? [{ ...group, rows: group.rows.filter((_, i) => i !== index) }, { name, rows }]
    : [group])
}

export interface MetaFocus { group: number; row?: number; value?: boolean; grip?: boolean }
interface MetaIssue {
  message: 'duplicateGroupName' | 'groupNameConflict' | 'duplicateFieldName' | 'missingFieldName'
  focus: MetaFocus
}

/** 在转成对象前定位冲突，避免同名值相互覆盖，或有值无名称的行被丢弃。 */
export function validateMetaGroups(groups: MetaGroup[]): MetaIssue | null {
  const names = new Set<string>()
  for (const [group, item] of groups.entries()) {
    const name = item.name.trim()
    if (names.has(name)) return { message: 'duplicateGroupName', focus: { group } }
    names.add(name)
  }
  for (const [group, item] of groups.entries()) {
    const keys = new Set<string>()
    for (const [row, field] of item.rows.entries()) {
      const key = field.key.trim()
      if (!key && field.value.trim()) return { message: 'missingFieldName', focus: { group, row } }
      if (!key) continue
      if (keys.has(key)) return { message: 'duplicateFieldName', focus: { group, row } }
      if (!item.name.trim() && names.has(key)) return { message: 'groupNameConflict', focus: { group, row } }
      keys.add(key)
    }
  }
  return null
}

function MetaValue({ value }: { value: string }) {
  return /^https?:\/\//i.test(value)
    ? <a href={value} target="_blank" rel="noreferrer">{value}</a>
    : value
}

/**
 * 资料分组编辑器：分组名 + 若干「名称 / 值 / 删除」行。
 * 添加分组在弹窗 tabs 行右侧；每个分组内可继续添加字段。受控，状态由调用方持有。
 */
export function MetaGroupsEditor({
  types,
  groups,
  onChange,
  focus,
  onFocusHandled,
}: {
  types?: readonly string[]
  groups: MetaGroup[]
  onChange: (groups: MetaGroup[], focus?: MetaFocus) => void
  focus?: MetaFocus | null
  onFocusHandled?: () => void
}) {
  const locale = useLocale()
  const errorId = useId()
  const issue = validateMetaGroups(groups)
  const choicesFor = metaKeyOptions(groups, types)
  const rootRef = useRef<HTMLDivElement>(null)
  const drag = useMetaRowDrag(groups, (next, at) => onChange(next, { ...at, grip: true }))
  useLayoutEffect(() => {
    if (!focus) return
    const group = rootRef.current?.querySelectorAll('.dash-meta-group')[focus.group]
    const selector = focus.grip ? '.dash-meta-grip' : focus.value ? '.dash-meta-value' : '.combo-input'
    const input = focus.row === undefined
      ? group?.querySelector<HTMLElement>(focus.grip ? '.dash-meta-group-grip' : '.dash-meta-group-name')
      : group?.querySelectorAll<HTMLElement>(selector)[focus.row]
    if (input) {
      input.focus({ preventScroll: true })
      if (!focus.value && input instanceof HTMLInputElement) input.select()
      input.scrollIntoView({ block: 'nearest' })
    }
    onFocusHandled?.()
  }, [focus, onFocusHandled])
  const updateGroup = (groupIndex: number, patch: Partial<MetaGroup>, target?: MetaFocus) => {
    onChange(groups.map((group, index) => (index === groupIndex ? { ...group, ...patch } : group)), target)
  }
  const updateRow = (groupIndex: number, rowIndex: number, patch: Partial<MetaRow>, target?: MetaFocus) => {
    onChange(groups.map((group, index) => index === groupIndex
      ? { ...group, rows: group.rows.map((row, i) => (i === rowIndex ? { ...row, ...patch } : row)) }
      : group), target)
  }
  const renderGrip = (position: DragPosition, label: string) => {
    const wholeGroup = position.row === undefined
    const title = t(wholeGroup ? 'moveMetaGroup' : 'moveMetaField')
    return (
      <button
        type="button"
        className={wholeGroup ? 'dash-meta-group-grip' : 'dash-meta-grip'}
        title={title}
        aria-label={`${title} · ${label}`}
        aria-keyshortcuts="ArrowUp ArrowDown"
        onPointerDown={event => drag.begin(event, position)}
        onKeyDown={event => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
          event.preventDefault()
          drag.step(position, event.key === 'ArrowUp' ? -1 : 1)
        }}
      >
        <IconGripVertical size={wholeGroup ? 16 : 14} stroke={wholeGroup ? 2 : 1.8} aria-hidden="true" />
      </button>
    )
  }
  return (
    <div className="dash-meta-edit" ref={rootRef}>
      {!groups.some(group => !group.name.trim()) && (
        <button type="button" className="task-create" data-meta-group={-1} onClick={() => onChange(
          [{ name: '', rows: [{ key: '', value: '' }] }, ...groups], { group: 0, row: 0 },
        )}>
          <IconPlus size={14} aria-hidden="true" />{t('addPlainField')}
        </button>
      )}
      {groups.map((group, groupIndex) => {
        const name = group.name.trim()
        const groupKey = projectMetaFieldKey(name)
        const groupIssue = issue?.focus.group === groupIndex ? issue : null
        const invalidName = Boolean(groupIssue && groupIssue.focus.row === undefined)
        return (
        <section className="dash-meta-group" data-meta-group={groupIndex} key={groupIndex} aria-label={name || t('ungrouped')}>
          <div className="dash-meta-group-head">
            {groups.length > 1 && renderGrip({ group: groupIndex }, name || t('ungrouped'))}
            <input
              className="dash-meta-group-name"
              type="text"
              placeholder={t('groupNamePlaceholder')}
              value={group.name}
              aria-label={t('groupName')}
              aria-invalid={invalidName}
              aria-describedby={invalidName ? errorId : undefined}
              onChange={(event) => updateGroup(groupIndex, { name: event.target.value })}
            />
            <div className="dash-meta-group-actions">
              <button
                type="button"
                className="btn-ghost dash-meta-icon dash-meta-group-add"
                title={t('addField')}
                aria-label={t('addField')}
                onClick={() => updateGroup(groupIndex, { rows: [...group.rows, { key: '', value: '' }] }, { group: groupIndex, row: group.rows.length })}
              >
                <IconPlus size={15} stroke={1.7} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn-ghost dash-meta-icon delete"
                title={t('deleteGroup')}
                aria-label={`${t('deleteGroup')} · ${name || t('ungrouped')}`}
                onClick={() => onChange(groups.filter((_, i) => i !== groupIndex))}
              >
                <IconTrash size={15} stroke={1.7} aria-hidden="true" />
              </button>
            </div>
          </div>
          {invalidName && groupIssue && <p id={errorId} role="alert" className="dash-meta-error">{t(groupIssue.message)}</p>}
          {group.rows.map((row, rowIndex) => {
            const key = row.key.trim()
            const options = choicesFor(group, row)
            const hint = projectMetaFieldHint(groupKey ?? key, locale)
            const invalid = groupIssue?.focus.row === rowIndex
            return (
            <div className="dash-meta-row" key={rowIndex}>
              {renderGrip({ group: groupIndex, row: rowIndex }, key || String(rowIndex + 1))}
              <ComboBox
                value={row.key}
                options={options.map(option => option.key)}
                optionLabel={value => projectMetaFieldLabel(value, locale)}
                optionNote={groupKey ? undefined : value => {
                  const spec = options.find(option => option.key === value)
                  return t(spec?.level === 'required' ? 'metaSuggestRequired' : 'metaSuggestOptional')
                }}
                placeholder={t('name')}
                menuWidth={locale === 'en' ? 224 : 164}
                menuClassName="project-modal-menu"
                inputProps={{ 'aria-label': t('propertyName'), 'aria-invalid': invalid, 'aria-describedby': invalid ? errorId : undefined }}
                onInputChange={key => updateRow(groupIndex, rowIndex, { key })}
                onChange={key => updateRow(groupIndex, rowIndex, { key }, { group: groupIndex, row: rowIndex, value: true })}
              />
              <div className="dash-meta-value-wrap">
                <input
                  className="dash-meta-value"
                  type="text"
                  placeholder={t('value')}
                  title={hint || undefined}
                  value={row.value}
                  aria-label={key ? `${t('propertyValue')} · ${key}` : t('propertyValue')}
                  onChange={(event) => updateRow(groupIndex, rowIndex, { value: event.target.value })}
                />
                {!name && key && !issue && (
                  <button type="button" className="btn-ghost dash-meta-icon dash-meta-convert" title={t('metaToGroup')}
                    aria-label={`${t('metaToGroup')} · ${key}`}
                    onClick={() => onChange(groupMetaField(groups, rowIndex), { group: groupIndex + 1, row: 0 })}>
                    <IconListTree size={16} aria-hidden="true" />
                  </button>
                )}
              </div>
              <button type="button" className="btn-ghost dash-meta-icon delete" title={t('deleteThisItem')}
                aria-label={`${t('deleteThisItem')} · ${key || rowIndex + 1}`}
                onClick={() => updateGroup(groupIndex, { rows: group.rows.filter((_, i) => i !== rowIndex) })}>
                <IconTrash size={14} stroke={1.7} aria-hidden="true" />
              </button>
              {invalid && <p id={errorId} role="alert" className="dash-meta-error">{t(groupIssue.message)}</p>}
            </div>
            )
          })}
        </section>
        )
      })}
    </div>
  )
}

interface CardProps {
  meta?: ProjectMeta
  description?: string
  types?: ProjectType[]
  languages?: string[]
  /** 「去补全」：打开编辑项目的扩展信息页签 */
  onEdit?: () => void
}

/**
 * 项目资料卡（概况页「资料」页签）：纯展示——简介、支持设备、资料分组。
 * 编辑统一走「编辑项目」弹窗，卡片自身没有编辑态。
 */
export function ProjectMetaCard({ meta, description, types, languages, onEdit }: CardProps) {
  const locale = useLocale()
  const groups = metaToGroups(meta)
    .map((group) => ({ ...group, rows: group.rows.filter((row) => row.key.trim() && row.value.trim()) }))
    .filter((group) => group.rows.length > 0)
  const hasDesc = Boolean(description?.trim())
  const hasTypes = (types ?? []).length > 0
  const hasLanguages = (languages ?? []).length > 0
  const empty = !hasDesc && !hasTypes && !hasLanguages && groups.length === 0
  /* 对外发布前应补的规范字段：只提示，不阻止保存，也不自动填值 */
  const states = projectMetaFieldStates(meta, types)
  const missingRequired = projectMetaFieldSpecs(types)
    .filter(spec => spec.level === 'required' && !states.get(spec.key))
    .map(spec => projectMetaFieldLabel(spec.key, locale))

  return (
    <section className="dash-panel dash-meta">
      <div className="dash-panel-head">
        <span className="dash-panel-title">{t('description')}</span>
      </div>

      {empty ? (
        <p className="dash-meta-empty">{t('noDescriptionYetUseEditProjectInTheTop')}</p>
      ) : (
        <>
          {hasDesc && <p className="dash-meta-desc-text">{description!.trim()}</p>}
          {hasTypes && (
            <div className="dash-meta-types-wrap">
              <span className="dash-meta-types-label">{t('supportedDevices')}</span>
              <div className="dash-meta-types" aria-label={t('supportedDevices')}>
              {types!.map((type) => {
                const Icon = DEVICE_TYPE_ICONS[type]
                return (
                  <span className="dash-meta-type" key={type} title={deviceLabel(type)}>
                    <Icon size={14} stroke={1.8} aria-hidden="true" />
                    {deviceLabel(type)}
                  </span>
                )
              })}
              </div>
            </div>
          )}
          {hasLanguages && (
            <div className="dash-meta-types-wrap">
              <span className="dash-meta-types-label">{shellT('supportedLanguages')}</span>
              <div className="dash-meta-types" aria-label={shellT('supportedLanguages')}>
                {languages!.map((code) => {
                  const language = APPLE_STORE_LANGUAGES.find((item) => item.code === code)
                  return (
                    <span className="dash-meta-type" key={code} title={code}>
                      {language ? appleStoreLanguageName(language, locale) : code}
                    </span>
                  )
                })}
              </div>
            </div>
          )}
          {missingRequired.length > 0 && (
            <div className="dash-meta-missing">
              <span>{t('metaMissingRequired')}</span>
              <strong>{missingRequired.join(locale === 'en' ? ', ' : '、')}</strong>
              {onEdit && (
                <button type="button" className="btn-ghost dash-meta-missing-edit" onClick={onEdit}>
                  {t('metaMissingRequiredEdit')}<IconArrowRight size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
          {groups.length > 0 && (
            <div className="dash-meta-groups">
              {groups.map((group) => group.name ? (
                <section className="dash-meta-group-card" key={`group:${group.name}`}>
                  <div className="dash-meta-group-title">{group.name}</div>
                  <dl className="dash-meta-list">
                    {group.rows.map(({ key, value }) => (
                      <div className="dash-meta-item" key={`${group.name}:${key}`}>
                        <dt>{key}</dt>
                        <dd><MetaValue value={value} /></dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ) : (
                <dl className="dash-meta-list" key="ungrouped">
                  {group.rows.map(({ key, value }) => (
                    <div className="dash-meta-item" key={key}>
                      <dt>{key}</dt>
                      <dd><MetaValue value={value} /></dd>
                    </div>
                  ))}
                </dl>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}
