import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IconAdjustmentsHorizontal, IconAlertCircle, IconArrowBackUp, IconArrowDown, IconArrowLeft, IconArrowUp, IconCheck, IconChevronLeft, IconChevronRight, IconCircleCheck, IconFilter, IconInbox, IconPlus, IconTrash } from '@tabler/icons-react'
import type { DiscoveryField, DiscoveryParser } from '../../../shared/discovery'
import { cleanParser, parseResponse } from '../../../shared/discovery-engine'
import { editorT as t, fieldName } from '../../messages/discoveryEditors'
import { Select } from '../common/Select'
import { Modal } from '../Modal'
import './editors.css'

interface FieldEditorProps {
  parser: DiscoveryParser
  sample: unknown
  title: string
  focusIndex?: number
  onApply: (parser: DiscoveryParser, sample: unknown) => void
  onClose: () => void
}

type Filter = NonNullable<DiscoveryParser['filter']>
type Transform = NonNullable<DiscoveryField['transform']>
type Row = DiscoveryField & { paths: string; expanded?: boolean }
export type FieldEditorRow = Row
const transforms: Transform[] = ['none', 'template', 'enum', 'date', 'base64', 'join', 'compact']
const operators: Filter['op'][] = ['exists', 'missing', 'equals', 'notEquals']
const valueTypes: DiscoveryField['type'][] = ['string', 'number', 'boolean', 'list', 'json']
const json = (value: unknown) => JSON.stringify(value, null, 2)

function transformInput(mode: Transform) {
  switch (mode) {
    case 'template': return [t('template'), '{user.name} · {value}']
    case 'enum': return [t('enum'), t('enumExample')]
    case 'date': return [t('dateFormat'), 'YYYY-MM-DD']
    case 'join': return [t('itemPath'), t('itemExample')]
  }
}

export function initialDraft(parser: DiscoveryParser, sample: unknown) {
  const filter: Filter = parser.filter ?? { path: '', op: 'exists' }
  const fields: Row[] = parser.fields.map(field => ({ ...field, paths: field.fallbackPaths?.join(', ') ?? '' }))
  return { fields, root: parser.root, filter, dedupeKey: parser.dedupeKey ?? '', text: json(parser.sample ?? sample ?? {}) }
}

function evaluate(draft: ReturnType<typeof initialDraft>, sample: unknown) {
  try {
    const value: unknown = JSON.parse(draft.text)
    const parser = cleanParser({
      root: draft.root,
      fields: draft.fields.map(({ paths, expanded, ...field }) => {
        const alternatives = paths.split(/[,，;；\n]/).map(path => path.trim()).filter(Boolean)
        return { ...field, fallbackPaths: alternatives.length ? alternatives : undefined }
      }),
      filter: draft.filter.path.trim() ? draft.filter : undefined,
      dedupeKey: draft.dedupeKey.trim() || undefined,
      // A generated fixture must never override live data on apply.
      ...(json(value) === json(sample ?? {}) ? {} : { sample: value }),
    })
    return { parser, value, result: parseResponse(parser, value) }
  } catch (error) {
    if (error instanceof SyntaxError) {
      const coords = /line ([0-9]+) column ([0-9]+)/.exec(error.message)
      const location = coords ? ' · ' + t('location', { line: coords[1], column: coords[2] }) : ''
      return { error: t('invalidSample') + location }
    }
    const index = error instanceof Error && 'fieldIndex' in error ? error.fieldIndex : undefined
    return { error: error instanceof Error ? error.message : t('failed'), fieldIndex: typeof index === 'number' ? index : undefined }
  }
}

export function MappingRow({ row, index, invalid, change, remove, canRemove = true, onMove, count = 0 }: {
  row: Row; index: number; invalid: boolean; change: (next: Partial<Row>) => void; remove: () => void
  canRemove?: boolean; onMove?: (to: number) => void; count?: number
}) {
  const mode = row.transform ?? 'none'
  const arg = transformInput(mode)
  const label = (key: Parameters<typeof t>[0]) => `${t(key)} ${index + 1}`
  const deleteTitle = t('removeField', { name: row.key || index + 1 })
  return <div data-mapping={index} className={invalid ? 'dse-invalid' : undefined}>
    <div className="dse-map">
      <div className="dse-names">
        <input aria-label={label('name')} value={row.label ?? ''} placeholder={fieldName(row.key, t('custom'))} maxLength={28}
          onChange={e => change({ label: e.target.value })} />
        <input className="dse-code" data-key aria-label={label('key')} value={row.key} placeholder={t('key')} maxLength={40}
          onChange={e => change({ key: e.target.value })} />
      </div>
      <div className="dse-path">
        <input className="dse-code" data-path aria-label={label('path')} value={row.path} placeholder="data.title"
          onChange={e => change({ path: e.target.value })} />
        <button className="dr-icon" title={label('extra')} aria-label={label('extra')} aria-expanded={!!row.expanded}
          data-active={!!row.paths.trim() || mode !== 'none'} onClick={() => change({ expanded: !row.expanded })}>
          <IconAdjustmentsHorizontal size={15} />
        </button>
      </div>
      <Select aria-label={label('type')} value={row.type} options={valueTypes.map(key => ({ value: key, label: t(key) }))}
        onChange={value => change({ type: value as Row['type'] })} menuWidth={110} align="left" menuClassName="project-modal-menu" />
      <div className="dse-required"><Select aria-label={label('required')} value={row.required ? 'required' : 'optional'}
        options={[{ value: 'required', label: t('required') }, { value: 'optional', label: t('optionalField') }]}
        onChange={value => change({ required: value === 'required' })} menuWidth={110} align="left" menuClassName="project-modal-menu" /></div>
      <input className="dse-code dse-fallback" aria-label={label('fallback')} value={row.fallback} placeholder={t('unset')}
        onChange={e => change({ fallback: e.target.value })} />
      <button className="dr-icon danger" title={deleteTitle} aria-label={deleteTitle} disabled={!canRemove} onClick={remove}><IconTrash size={15} /></button>
    </div>
    {row.expanded && <div className="dse-options">
      {onMove && <div className="dse-move">
        <button type="button" className="dr-btn small" disabled={index === 0} onClick={() => onMove(index - 1)}><IconArrowUp size={14} />{t('moveUp')}</button>
        <button type="button" className="dr-btn small" disabled={index === count - 1} onClick={() => onMove(index + 1)}><IconArrowDown size={14} />{t('moveDown')}</button>
      </div>}
      <label>{t('alternates')}<input className="dse-code" aria-label={label('alternate')} value={row.paths} placeholder="name, user.login"
        onChange={e => change({ paths: e.target.value })} /></label>
      <label>{t('transform')}<Select aria-label={label('transform')} value={mode} options={transforms.map(key => ({ value: key, label: t(key) }))}
        onChange={value => {
          const transform = value as Transform
          change({ transform, argument: '', type: transform === 'none' || transform === 'enum' ? row.type : 'string' })
        }} menuWidth={150} align="left" menuClassName="project-modal-menu" /></label>
      {arg && <label>{arg[0]}<input className="dse-code" aria-label={label('argument')} value={row.argument ?? ''}
        placeholder={arg[1]} onChange={e => change({ argument: e.target.value })} /></label>}
    </div>}
  </div>
}

export function ResultList({ parser, result, index, page }: {
  parser: DiscoveryParser; result: ReturnType<typeof parseResponse>; index: number; page: (index: number) => void
}) {
  const count = result.output.length
  const item = result.output[index]
  const stats = filterStats(parser, result)
  return <>
    <div className="dr-bar dr-spread dse-result-bar">
      <strong><IconCircleCheck size={15} />{t('results')}</strong>
      <div className="dr-bar">
        <button className="dr-icon" title={t('previous')} aria-label={t('previous')} disabled={!index} onClick={() => page(index - 1)}><IconChevronLeft size={14} /></button>
        <span>{count ? index + 1 : 0} / {count}</span>
        <button className="dr-icon" title={t('next')} aria-label={t('next')} disabled={index + 1 >= count} onClick={() => page(index + 1)}><IconChevronRight size={14} /></button>
      </div>
    </div>
    {stats.length > 0 && <div className="dse-stats">{[t('total', { n: result.total }), ...stats].join(' · ')}</div>}
    {!item ? <div className="dr-empty"><IconInbox size={18} />{result.total ? t('noMatches') : t('empty')}</div> :
      <div className="dr-results">
        {parser.fields.map(field => {
          const raw = Object.hasOwn(item, field.key) ? item[field.key] : undefined
          const value = typeof raw === 'object' ? JSON.stringify(raw) : String(raw)
          return <div key={field.key}>
            <span>{field.label || fieldName(field.key)}</span>
            {raw === undefined ? <span className="dse-sub">{t('noHit')}</span> : <span>{value.slice(0, 280)}{value.length > 280 && '…'}</span>}
          </div>
        })}
      </div>}
  </>
}

export function filterStats(parser: DiscoveryParser, result: ReturnType<typeof parseResponse>) {
  return [
    parser.filter && t('filtered', { n: result.filtered }),
    parser.dedupeKey && t('duplicates', { n: result.duplicates }),
  ].filter(Boolean)
}

export function FieldEditor({ parser, sample, title, focusIndex, onApply, onClose }: FieldEditorProps) {
  const [draft, setDraft] = useState(() => initialDraft(parser, sample))
  const { fields, filter, dedupeKey, root, text } = draft
  const [expanded, setExpanded] = useState(!!(parser.filter || parser.dedupeKey))
  const [index, setIndex] = useState(0)
  const form = useRef<HTMLDivElement>(null)
  const report = useMemo(() => evaluate(draft, sample), [draft, sample])
  const { result, fieldIndex } = report
  const status = !result ? t('failed') : [
    t('parsed', { n: result.output.length }), ...filterStats(report.parser, result),
    result.pathFallbacks && t('alternatives', { n: result.pathFallbacks }),
    result.fallbacks && t('fallbacks', { n: result.fallbacks }),
    result.skipped && t('skips', { n: result.skipped }),
  ].filter(Boolean).join(' · ')

  function update(changes: Partial<typeof draft>) {
    setDraft({ ...draft, ...changes })
    setIndex(0)
  }
  function locate(i: number) {
    const row = form.current?.querySelector(`[data-mapping="${i}"]`)
    const key = row?.querySelector<HTMLInputElement>('[data-key]')
    const target = !key?.value.trim() ? key : row?.querySelector<HTMLInputElement>('[data-path]')
    target?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
  }
  useLayoutEffect(() => { if (focusIndex !== undefined) locate(focusIndex) }, [focusIndex])

  return <Modal open width={1060} fixedHeight={728} className="dse dse-fields" onClose={onClose}
    title={<header className="dse-head">
      <button className="dse-icon" title={t('back')} aria-label={t('back')} onClick={onClose}><IconArrowLeft size={16} /></button>
      <span className="dse-truncate">{title}</span> / <h3>{t('parse')}</h3>
    </header>}
    footer={<>
      <span role="status" className={result ? 'dse-sub' : 'dse-error'}>{status}</span>
      <button className="dse-btn" onClick={onClose}>{t('cancel')}</button>
      <button className="btn-primary" disabled={!result} onClick={() => result && onApply(report.parser, report.value)}>
        <IconCheck size={16} />{t('applyParser')}
      </button>
    </>}>
    <div ref={form} className="dse-form" spellCheck={false}>
      <div className="dse-bar">
        <strong>{t('scope')}</strong>
        <button className="dse-link" onClick={() => { update(initialDraft(parser, sample)); setExpanded(!!(parser.filter || parser.dedupeKey)) }}>
          <IconArrowBackUp size={14} />{t('reset')}
        </button>
      </div>
      <div className="dse-root">
        <label>{t('root')}<input className="dse-code" value={root} placeholder="$" autoFocus={focusIndex === undefined}
          onChange={e => update({ root: e.target.value })} /></label>
        <button className="dse-btn" aria-expanded={expanded} data-active={!!(filter.path.trim() || dedupeKey.trim())}
          onClick={() => setExpanded(!expanded)}><IconFilter size={15} />{t('refine')}</button>
      </div>
      {expanded && <div className="dse-options dse-records">
        <label>{t('keep')}<input className="dse-code" value={filter.path} placeholder={t('noFilter')}
          onChange={e => update({ filter: { ...filter, path: e.target.value } })} /></label>
        <label>{t('condition')}<Select aria-label={t('condition')} value={filter.op}
          options={operators.map(key => ({ value: key, label: t(key) }))}
          onChange={value => update({ filter: { ...filter, op: value as Filter['op'] } })} menuWidth={130} align="left" menuClassName="project-modal-menu" /></label>
        {(filter.op === 'equals' || filter.op === 'notEquals') && <label>{t('matchValue')}<input value={filter.value ?? ''}
          onChange={e => update({ filter: { ...filter, value: e.target.value } })} /></label>}
        <label>{t('dedupe')}<input className="dse-code" value={dedupeKey} placeholder={t('noDedupe')}
          onChange={e => update({ dedupeKey: e.target.value })} /></label>
      </div>}
      <div className="dse-bar dse-section">
        <strong>{t('fields')}<small>{fields.length}</small></strong>
        <button className="dse-btn" disabled={fields.length >= 32} title={fields.length >= 32 ? t('maxFields') : undefined} onClick={() => {
          update({ fields: [...fields, { key: '', path: '', paths: '', type: 'string', required: false, fallback: '' }] })
          requestAnimationFrame(() => locate(fields.length))
        }}><IconPlus size={14} />{t('addField')}</button>
      </div>
      <div className="dse-map dse-columns">
        <span>{t('nameAndKey')}</span><span>{t('pathAndTransform')}</span><span>{t('type')}</span>
        <span>{t('required')}</span><span>{t('fallback')}</span>
      </div>
      {fields.map((row, i) => <MappingRow key={i} index={i} row={row} invalid={fieldIndex === i}
        change={patch => update({ fields: fields.map((field, n) => i === n ? { ...field, ...patch } : field) })}
        remove={() => update({ fields: fields.filter((_, n) => i !== n) })} />)}
    </div>
    <div className="dse-sample">
      <div className="dse-bar">
        <strong>{t('sample')}</strong>
        <div className="dse-line"><small>{t('offline')}</small>
          <button className="dse-icon" title={t('resetSample')} aria-label={t('resetSample')} onClick={() => update({ text: json(sample ?? {}) })}>
            <IconArrowBackUp size={15} />
          </button>
        </div>
      </div>
      <textarea value={text} spellCheck={false} aria-label={t('sample')} onChange={e => update({ text: e.target.value })} />
      <div aria-live="polite">
        {result ? <ResultList parser={report.parser} result={result} index={index} page={setIndex} /> :
          <div className="dse-error" role="alert">
            <IconAlertCircle size={16} /><div>{report.error}
              {fieldIndex !== undefined && <button className="dse-link" onClick={() => locate(fieldIndex)}>{t('locate', { n: fieldIndex + 1 })}</button>}
            </div>
          </div>}
      </div>
    </div>
  </Modal>
}
