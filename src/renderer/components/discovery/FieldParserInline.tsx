import { useEffect, useMemo, useRef, useState } from 'react'
import { IconAlertCircle, IconArrowBackUp, IconFilter, IconPlus } from '@tabler/icons-react'
import type { DiscoveryParser } from '../../../shared/discovery'
import { parseResponse } from '../../../shared/discovery-engine'
import { editorT as t } from '../../messages/discoveryEditors'
import { Select } from '../common/Select'
import { ruleT as rt } from '../../messages/discoveryRules'
import { filterStats, initialDraft, MappingRow } from './FieldEditor'
import './field-parser-inline.css'

type Draft = ReturnType<typeof initialDraft>
type Filter = NonNullable<DiscoveryParser['filter']>
type Report =
  | { ok: true; parser: DiscoveryParser; result: ReturnType<typeof parseResponse>; error: ''; invalid?: undefined }
  | { ok: false; parser?: undefined; result?: undefined; error: string; invalid?: number }

function toParser(base: DiscoveryParser, draft: Draft): DiscoveryParser {
  const fields = draft.fields.map(({ paths, expanded: _expanded, fallbackPaths: _fallback, ...field }) => {
    const alternatives = paths.split(/[,，;；\n]/).map(path => path.trim()).filter(Boolean)
    return alternatives.length ? { ...field, fallbackPaths: alternatives } : field
  })
  const next: DiscoveryParser = { root: draft.root, fields }
  if (base.sample !== undefined) next.sample = base.sample
  if (draft.filter.path.trim()) next.filter = draft.filter
  if (draft.dedupeKey.trim()) next.dedupeKey = draft.dedupeKey.trim()
  return next
}

function move<T>(values: T[], from: number, to: number) {
  const next = values.slice()
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

/** Inline field mapping editor used inside the rule editor (no nested modal). */
export function FieldParserInline({ parser, sample, onChange }: {
  parser: DiscoveryParser; sample: unknown; onChange: (parser: DiscoveryParser) => void
}) {
  const [draft, setDraft] = useState<Draft>(() => initialDraft(parser, sample))
  const [filtersOpen, setFiltersOpen] = useState(() => Boolean(parser.filter?.path || parser.dedupeKey))
  const initial = useRef(parser)
  const sent = useRef<DiscoveryParser | null>(null)
  const form = useRef<HTMLDivElement>(null)
  const { fields, filter, dedupeKey, root } = draft

  useEffect(() => {
    if (parser === sent.current) return
    setDraft(initialDraft(parser, sample))
    setFiltersOpen(Boolean(parser.filter?.path || parser.dedupeKey))
    initial.current = parser
    sent.current = null
  }, [parser])

  function update(next: Draft) {
    setDraft(next)
    const nextParser = toParser(parser, next)
    sent.current = nextParser
    onChange(nextParser)
  }
  function changeField(index: number, patch: Partial<Draft['fields'][number]>) {
    update({ ...draft, fields: fields.map((field, i) => i === index ? { ...field, ...patch } : field) })
  }
  function locate(index: number) {
    const row = form.current?.querySelector(`[data-mapping="${index}"]`)
    const key = row?.querySelector<HTMLInputElement>('[data-key]')
    const target = !key?.value.trim() ? key : row?.querySelector<HTMLInputElement>('[data-path]')
    target?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
  }
  function addField() {
    if (fields.length >= 32) return
    let n = 1
    while (fields.some(field => field.key === `extra${n}`)) n++
    update({ ...draft, fields: [...fields, { key: `extra${n}`, label: rt('newField', { n }), path: '', paths: '', type: 'string', required: false, fallback: '' }] })
    requestAnimationFrame(() => locate(fields.length))
  }
  function removeField(index: number) {
    if (fields.length <= 1) return
    update({ ...draft, fields: fields.filter((_, i) => i !== index) })
  }
  function reset() {
    const original = initial.current
    setDraft(initialDraft(original, sample))
    setFiltersOpen(Boolean(original.filter?.path || original.dedupeKey))
    sent.current = original
    onChange(original)
  }

  const report = useMemo<Report>(() => {
    try {
      const next = toParser(parser, draft)
      const result = parseResponse(next, sample)
      return { ok: true, parser: next, result, error: '' }
    } catch (error) {
      const index = error && typeof error === 'object' && 'fieldIndex' in error ? Number((error as { fieldIndex: unknown }).fieldIndex) : undefined
      return { ok: false, error: error instanceof Error ? error.message : t('failed'), invalid: Number.isInteger(index) ? index : undefined }
    }
  }, [parser, draft, sample])
  const status = report.ok ? [
    t('parsed', { n: report.result.output.length }), ...filterStats(report.parser, report.result),
    report.result.pathFallbacks ? t('alternatives', { n: report.result.pathFallbacks }) : '',
    report.result.fallbacks ? t('fallbacks', { n: report.result.fallbacks }) : '',
    report.result.skipped ? t('skips', { n: report.result.skipped }) : '',
  ].filter(Boolean).join(' · ') : ''

  return <div ref={form} className="dse dr-inline-field-parser">
    <div className="drf-scope">
      <div className="dr-bar dr-spread">
        <strong>{t('scope')}</strong>
        <button type="button" className="dr-btn small" onClick={reset}><IconArrowBackUp size={14} />{t('reset')}</button>
      </div>
      <div className="dse-root">
        <label>{t('root')}<input className="dse-code" value={root} placeholder="$" onChange={e => update({ ...draft, root: e.target.value })} /></label>
        <button type="button" className="dr-btn small" aria-expanded={filtersOpen} data-active={!!(filter.path.trim() || dedupeKey.trim())}
          onClick={() => setFiltersOpen(!filtersOpen)}><IconFilter size={15} />{t('refine')}</button>
      </div>
      {filtersOpen && <div className="dse-options dse-records">
        <label>{t('keep')}<input className="dse-code" value={filter.path} placeholder={t('noFilter')}
          onChange={e => update({ ...draft, filter: { ...filter, path: e.target.value } })} /></label>
        <label>{t('condition')}<Select aria-label={t('condition')} value={filter.op}
          options={(['exists', 'missing', 'equals', 'notEquals'] as const).map(key => ({ value: key, label: t(key) }))}
          onChange={value => update({ ...draft, filter: { ...filter, op: value as Filter['op'] } })} menuWidth={130} align="left" menuClassName="project-modal-menu" /></label>
        {(filter.op === 'equals' || filter.op === 'notEquals') && <label>{t('matchValue')}<input value={filter.value ?? ''}
          onChange={e => update({ ...draft, filter: { ...filter, value: e.target.value } })} /></label>}
        <label>{t('dedupe')}<input className="dse-code" value={dedupeKey} placeholder={t('noDedupe')}
          onChange={e => update({ ...draft, dedupeKey: e.target.value })} /></label>
      </div>}
    </div>
    <div className="drf-grid">
      <div className="drf-main">
        <div className="dr-bar dr-spread dse-section">
          <strong>{t('fields')}<span className="dr-count">{fields.length}</span></strong>
          <button type="button" className="dr-btn small" disabled={fields.length >= 32} title={fields.length >= 32 ? t('maxFields') : undefined}
            onClick={addField}><IconPlus size={14} />{t('addField')}</button>
        </div>
        <div className="dse-map dse-columns">
          <span>{t('nameAndKey')}</span><span>{t('pathAndTransform')}</span><span>{t('type')}</span>
          <span>{t('required')}</span><span>{t('fallback')}</span>
        </div>
        {fields.map((row, i) => <MappingRow key={i} index={i} row={row} invalid={!report.ok && report.invalid === i}
          canRemove={fields.length > 1} count={fields.length} onMove={to => update({ ...draft, fields: move(fields, i, to) })}
          change={patch => changeField(i, patch)} remove={() => removeField(i)} />)}
        {report.ok ? <div className="drf-status" role="status">{status}</div> :
          <div className="drf-error" role="alert"><IconAlertCircle size={16} /><div>{report.error}
            {report.invalid !== undefined && <button type="button" className="dr-btn small" onClick={() => locate(report.invalid!)}>{t('locate', { n: report.invalid + 1 })}</button>}
          </div></div>}
      </div>
    </div>
  </div>
}
