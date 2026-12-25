import { useRef } from 'react'
import { IconArrowBackUp, IconArrowDown, IconArrowUp, IconTrash } from '@tabler/icons-react'
import type { DiscoveryPage, DiscoveryPageColumn, DiscoveryPageTool, DiscoveryRule } from '../../../shared/discovery'
import { defaultDiscoveryPage, discoveryPage, discoveryPageFields } from '../../../shared/discovery-page'
import { fieldLabel, fieldTitles, ruleT as t } from '../../messages/discoveryRules'
import { Select } from '../common/Select'
import './rule-page.css'

type Labels = Pick<DiscoveryPageColumn, 'label' | 'labelEn'>
type Update = (patch: Partial<DiscoveryPage>) => void

const toolNames = {
  params: 'paramsTitle', charts: 'chartList', categories: 'pageCategory', search: 'pageSearch', status: 'pageStatus',
  refresh: 'pageRefresh', bulk: 'pageBulk', filter: 'kindFilterShort', sort: 'pageSort', layout: 'pageSwitch',
} as const satisfies Record<DiscoveryPageTool, Parameters<typeof t>[0]>
const tools = Object.keys(toolNames) as DiscoveryPageTool[]

function toggle<T>(items: T[], item: T) {
  return items.includes(item) ? items.filter(value => value !== item) : [...items, item]
}

export function OrderButtons<T>({ name, items, index, onChange }: {
  name: string; items: T[]; index: number; onChange: (next: T[], index: number) => void
}) {
  function move(to: number) {
    const next = items.slice()
    next.splice(to, 0, ...next.splice(index, 1))
    onChange(next, to)
  }
  return <>
    <button type="button" className="dr-icon" data-move="up" title={t('up', { name })} aria-label={t('up', { name })}
      disabled={index <= 0} onClick={() => move(index - 1)}><IconArrowUp size={14} /></button>
    <button type="button" className="dr-icon" data-move="down" title={t('down', { name })} aria-label={t('down', { name })}
      disabled={index < 0 || index >= items.length - 1} onClick={() => move(index + 1)}><IconArrowDown size={14} /></button>
  </>
}

function Titles({ name, row, hints, disabled, edit }: {
  name: string; row: Labels; hints?: Labels; disabled?: boolean; edit: (patch: Labels) => void
}) {
  return <>
    <input name="label" maxLength={24} aria-label={`${name} ${t('pageTitleZh')}`} disabled={disabled}
      placeholder={hints?.label ?? t('pageTitleZh')} value={row.label ?? ''} onChange={e => edit({ label: e.target.value || undefined })} />
    <input name="labelEn" maxLength={48} aria-label={`${name} ${t('pageTitleEn')}`} disabled={disabled}
      placeholder={hints?.labelEn ?? t('pageTitleEn')} value={row.labelEn ?? ''} onChange={e => edit({ labelEn: e.target.value || undefined })} />
  </>
}

function Columns({ rule, page, effective, update }: {
  rule: DiscoveryRule; page: DiscoveryPage; effective: DiscoveryPage; update: Update
}) {
  const list = useRef<HTMLDivElement>(null)
  const used = new Set(page.columns.map(c => c.field))
  const choices = discoveryPageFields(rule).filter(field => !used.has(field)).map(field => {
    const label = fieldLabel(field)
    return { value: field, label: label === field ? field : `${label} · ${field}` }
  })
  function add(field: string) {
    update({ columns: [...page.columns, { field }] })
    requestAnimationFrame(() => list.current?.querySelector<HTMLInputElement>('[data-column]:last-child input')?.focus())
  }
  return <div ref={list} className="dr-page-columns">
    <div className="dr-bar dr-spread">
      <strong>{t('pageColumns')}</strong>
      <div data-action="add-column">
        <Select aria-label={t('pageAddColumn')} value="" placeholder={t('pageAddColumn')} options={choices} onChange={add}
          disabled={!choices.length || used.size >= 16} menuWidth={200} searchable={choices.length > 10} menuClassName="project-modal-menu" />
      </div>
    </div>
    <div className="dr-page-row dr-page-headings">
      <span>{t('dataField')}</span><span>{t('pageTitleZh')}</span><span>{t('pageTitleEn')}</span>
    </div>
    {page.columns.map((column, i) => {
      const name = fieldLabel(column.field)
      const required = column.field === 'title'
      const title = required ? t('pageKeepTitle') : t('remove', { name })
      return <div key={column.field} data-column={column.field} className="dr-page-row">
        <div className="dr-page-field" title={column.field}>
          <span>{name}</span>
          {!effective.columns.some(c => c.field === column.field) && <small>{t('pageInactive')}</small>}
        </div>
        <Titles name={name} row={column} hints={fieldTitles(column.field)}
          edit={patch => update({ columns: page.columns.map(c => c === column ? { ...c, ...patch } : c) })} />
        <div className="dr-page-order">
          <OrderButtons name={name} items={page.columns} index={i} onChange={columns => update({ columns })} />
          <button type="button" className="dr-icon danger" data-action="remove-column" title={title} aria-label={title} disabled={required}
            onClick={() => update({ columns: page.columns.filter(c => c !== column) })}><IconTrash size={14} /></button>
        </div>
      </div>
    })}
  </div>
}

function Toolbar({ page, effective, update }: { page: DiscoveryPage; effective: DiscoveryPage; update: Update }) {
  const rows = [...new Set([...page.toolbar, ...tools])]
  return <div className="dr-page-toolbar">
    <strong>{t('pageToolbar')}</strong>
    {rows.map((tool, i) => {
      const checked = i < page.toolbar.length
      const name = t(toolNames[tool])
      return <div className="dr-page-tool" data-tool={tool} key={tool}>
        <label className="dr-page-check">
          <input type="checkbox" checked={checked} onChange={() => update({ toolbar: toggle(page.toolbar, tool) })} />{name}
          {checked && !effective.toolbar.includes(tool) && <small>{t('pageInactive')}</small>}
        </label>
        <OrderButtons name={name} items={page.toolbar} index={checked ? i : -1} onChange={toolbar => update({ toolbar })} />
      </div>
    })}
    <div className="dr-page-style">
      <span>{t('pageStyle')}</span>
      <div className="task-tabs" role="group" aria-label={t('pageStyle')}>
        {(['tabs', 'menu'] as const).map(categories => (
          <button key={categories} type="button" data-categories={categories} aria-pressed={page.categories === categories}
            className={page.categories === categories ? 'active' : ''} onClick={() => update({ categories })}>
            {t(categories === 'tabs' ? 'pageTabs' : 'pageMenu')}
          </button>
        ))}
      </div>
    </div>
    <div className="dr-page-style">
      <span>{t('pageDefaultLayout')}{page.layout !== effective.layout && <small>{t('pageInactive')}</small>}</span>
      <div className="task-tabs" role="group" aria-label={t('pageDefaultLayout')}>
        {(['list', 'grid'] as const).map(layout => (
          <button key={layout} type="button" data-layout={layout} aria-pressed={page.layout === layout}
            className={page.layout === layout ? 'active' : ''} onClick={() => update({ layout })}>
            {t(layout === 'list' ? 'listGroup' : 'pageGrid')}
          </button>
        ))}
      </div>
    </div>
    <div className="dr-page-style dr-page-detail-layout">
      <span>{t('detailLayout')}</span>
      <div className="task-tabs" role="group" aria-label={t('detailLayout')}>
        {(['tabs', 'stack'] as const).map(detailLayout => (
          <button key={detailLayout} type="button" data-detail-layout={detailLayout} aria-pressed={page.detailLayout === detailLayout}
            className={page.detailLayout === detailLayout ? 'active' : ''} onClick={() => update({ detailLayout })}>
            {t(detailLayout === 'tabs' ? 'detailTabs' : 'detailStack')}
          </button>
        ))}
      </div>
    </div>
    <p className="dr-request-hint dr-page-detail-hint">{t('detailLayoutHint')}</p>
  </div>
}

export function RulePageEditor({ rule, onChange }: { rule: DiscoveryRule; onChange: (page?: DiscoveryPage) => void }) {
  const defaults = defaultDiscoveryPage(rule)
  const page = rule.page ?? defaults
  const update: Update = patch => onChange({ ...page, ...patch })
  // Determine availability without validating partially typed titles until Run test.
  const effective = discoveryPage({ ...rule, page: { ...page,
    columns: page.columns.map(({ field }) => ({ field })),
  } })
  return <div className="dr-workbench-pane dr-page-pane">
    <div className="dr-base-head dr-spread">
      <strong>{t('pageLayout')}</strong>
      <button type="button" className="dr-btn small" data-action="reset-page" onClick={() => onChange(undefined)}>
        <IconArrowBackUp size={14} />{t('reset')}
      </button>
    </div>
    <div className="dr-page-grid">
      <div className="dr-page-content">
        <div className="dr-page-actions">
          <strong>{t('pageActions')}</strong>
          {(['configure', 'add'] as const).map(action => (
            <label className="dr-page-check" key={action} data-page-action={action}>
              <input type="checkbox" checked={page.actions.includes(action)} onChange={() => update({ actions: toggle(page.actions, action) })} />
              {t(action === 'configure' ? 'pageConfigure' : 'pageAdd')}
            </label>
          ))}
        </div>
        <Columns rule={rule} page={page} effective={effective} update={update} />
      </div>
      <Toolbar page={page} effective={effective} update={update} />
    </div>
  </div>
}
