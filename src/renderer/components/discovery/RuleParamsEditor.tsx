import { useId, useRef, useState } from 'react'
import { IconChevronDown, IconPlus, IconTrash } from '@tabler/icons-react'
import type { DiscoveryParam, DiscoveryParamOption } from '../../../shared/discovery'
import { ruleT as t } from '../../messages/discoveryRules'
import { taskT } from '../../messages/tasks'
import { Select } from '../common/Select'
import { ParamChoice } from './ParamChoice'

type Update = (patch: Partial<DiscoveryParam>) => void
const typeLabels = { select: 'paramSingle', 'multi-select': 'paramMulti', text: 'paramText', number: 'paramNumber' } as const

function unused(prefix: string, used: string[]) {
  for (let n = 1; ; n++) {
    const candidate = prefix.slice(0, 32 - String(n).length) + n
    if (!used.includes(candidate)) return candidate
  }
}

function OptionsEditor({ param, update }: { param: DiscoveryParam; update: Update }) {
  const options = param.options ?? []
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<number>()
  const [pending, setPending] = useState<{ index: number; text: string }>()
  const filter = query.trim().toLowerCase()
  const multi = param.type === 'multi-select'
  const comma = multi && (pending?.text.includes(',') || options.some(o => o.value.includes(',')))
  function edit(i: number, patch: Partial<DiscoveryParamOption> | null) {
    const next = options.slice()
    if (patch) next[i] = { ...next[i], ...patch }
    else next.splice(i, 1)
    const previous = options[i].value
    const replacement = patch ? next[i].value : undefined
    const current = param.default
    const value = Array.isArray(current)
      ? current.flatMap(v => v !== previous ? [v] : replacement === undefined ? [] : [replacement])
      : current === previous ? replacement ?? next[0]?.value : current
    update({ options: next, default: value })
  }
  function editValue(i: number, text: string) {
    const value = text.trim()
    // Keep incomplete input out of the option keys and their selected defaults.
    if (!value || (multi && value.includes(',')) || options.some((o, j) => j !== i && o.value.trim() === value)) {
      setPending({ index: i, text })
      return
    }
    setPending(undefined)
    edit(i, { value: text })
  }
  function add() {
    const value = unused('option', options.map(o => o.value))
    setQuery('')
    update({ options: [...options, { value }] })
    requestAnimationFrame(() => list.current?.querySelector<HTMLInputElement>('.dr-param-option:last-child input')?.select())
  }
  return <div className="dr-param-options">
    <div className="dr-bar">
      {(options.length > 10 || query) && <input type="search" placeholder={taskT('search')} aria-label={taskT('search')} value={query}
        onChange={e => setQuery(e.target.value)} />}
      <button type="button" className="dr-btn small" data-action="add-option" disabled={options.length >= 300} onClick={add}>
        <IconPlus size={14} />{t('addParamOption')}
      </button>
    </div>
    {(pending || comma) && <small className="dr-error" role="alert">{t(comma ? 'paramMultiComma' : 'paramInvalidValue')}</small>}
    <div ref={list} className="dr-param-option-list">
      <div className="dr-param-columns"><span>{t('paramOptionValue')}</span><span>{t('paramLabel')}</span><span>{t('paramLabelEn')}</span><span>{t('paramPin')}</span></div>
      {options.map((option, i) => {
        if (filter && editing !== i && ![option.value, option.label, option.labelEn].some(s => s?.toLowerCase().includes(filter))) return null
        const remove = t('remove', { name: option.label || option.value })
        return <div className="dr-param-option" key={i} data-value={option.value} onFocus={() => setEditing(i)}
          onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setEditing(undefined) }}>
          <input className="dr-mono" name="value" maxLength={64} aria-label={`${t('paramOptionValue')} ${i + 1}`} spellCheck={false}
            aria-invalid={pending?.index === i || (multi && option.value.includes(','))}
            value={pending?.index === i ? pending.text : option.value} onChange={e => editValue(i, e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() }}
            onBlur={e => {
              setPending(undefined)
              if (!pending && option.value !== option.value.trim()) edit(i, { value: e.currentTarget.value.trim() })
            }} />
          <input name="label" maxLength={64} aria-label={`${t('paramLabel')} ${i + 1}`} placeholder={option.value} value={option.label ?? ''}
            onChange={e => edit(i, { label: e.target.value })} />
          <input name="labelEn" maxLength={96} aria-label={`${t('paramLabelEn')} ${i + 1}`} value={option.labelEn ?? ''}
            onChange={e => edit(i, { labelEn: e.target.value || undefined })} />
          <input type="checkbox" aria-label={`${t('paramPin')} ${option.value}`} checked={!!option.pinned}
            onChange={e => edit(i, { pinned: e.target.checked || undefined })} />
          <button type="button" className="dr-icon danger" data-action="remove-option" title={remove} aria-label={remove}
            disabled={options.length <= 1} onClick={() => edit(i, null)}><IconTrash size={14} /></button>
        </div>
      })}
      {filter && <div className="dr-param-no-match">{taskT('noMatches')}</div>}
    </div>
  </div>
}

function ParamCard({ param, otherNames, update, remove }: {
  param: DiscoveryParam; otherNames: string[]; update: Update; remove: () => void
}) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const previousOptions = useRef(param.options)
  const options = param.options ?? []
  const choice = param.type === 'select' || param.type === 'multi-select'
  const scalar = Array.isArray(param.default) ? param.default[0] ?? '' : param.default ?? ''
  function changeType(type: DiscoveryParam['type']) {
    if (type === param.type) return
    if (type === 'text' || type === 'number') {
      if (choice) previousOptions.current = options
      const value = type === 'text' || !scalar ? scalar : Number.isFinite(Number(scalar)) ? String(Number(scalar)) : ''
      update({ type, options: undefined, default: value })
      return
    }
    const saved = param.options ?? previousOptions.current
    const first = scalar && scalar.length <= 64 && !scalar.includes(',') ? scalar : 'option1'
    const next = saved?.length ? saved : [{ value: first }, { value: unused('option', [first]) }]
    const value = next.some(o => o.value === scalar) ? scalar : next[0].value
    update({ type, options: next, default: type === 'select' ? value : [value] })
    if (!saved?.length) setExpanded(true)
  }
  function commitName() {
    const name = param.name.trim()
    if (!name || otherNames.includes(name)) update({ name: unused(name.replace(/\d+$/, '') || 'param', otherNames) })
    else if (name !== param.name) update({ name })
  }
  return <div className="dr-param-card" data-param={param.name}>
    <div className="form-row dr-param-names">
      <div className="field"><label htmlFor={`${id}-name`}>{t('paramKey')}</label>
        <input id={`${id}-name`} name="name" className="dr-mono" value={param.name} maxLength={32} spellCheck={false}
          onChange={e => update({ name: e.target.value })} onBlur={commitName} /></div>
      <div className="field"><label htmlFor={`${id}-label`}>{t('paramLabel')}</label>
        <input id={`${id}-label`} name="label" value={param.label} placeholder={param.name} maxLength={24}
          onChange={e => update({ label: e.target.value })} /></div>
      <div className="field"><label htmlFor={`${id}-en`}>{t('paramLabelEn')}</label>
        <input id={`${id}-en`} name="labelEn" value={param.labelEn ?? ''} maxLength={48}
          onChange={e => update({ labelEn: e.target.value || undefined })} /></div>
    </div>
    <div className="form-row form-row-2">
      <div className="field dr-param-type"><label htmlFor={`${id}-type`}>{t('paramType')}</label>
        <Select id={`${id}-type`} value={param.type} align="left" menuClassName="project-modal-menu"
          options={Object.entries(typeLabels).map(([value, key]) => ({ value, label: t(key) }))}
          onChange={value => changeType(value as DiscoveryParam['type'])} /></div>
      <div className="field dr-param-default"><label htmlFor={`${id}-default`}>{t('paramDefault')}</label>
        {choice ? <ParamChoice id={`${id}-default`} param={param} value={param.default} showValues onChange={value => update({ default: value })} />
            : <input id={`${id}-default`} name="default" type={param.type} step={param.type === 'number' ? 'any' : undefined}
              maxLength={128} value={scalar} onChange={e => update({ default: e.target.value })} />}
      </div>
    </div>
    <div className="dr-param-actions">
      <label className="dr-param-check"><input type="checkbox" checked={!!param.persist}
        onChange={e => update({ persist: e.target.checked || undefined })} />{t('paramPersist')}</label>
      {choice && <button type="button" className="dr-param-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <IconChevronDown size={14} className={`dr-caret${expanded ? ' open' : ''}`} />
        {t('paramOptionsSummary', { count: options.length, pinned: options.filter(o => o.pinned).length })}
      </button>}
      <button type="button" className="dr-icon danger" data-action="remove-param" title={t('paramRemove')} aria-label={t('paramRemove')} onClick={remove}>
        <IconTrash size={15} />
      </button>
    </div>
    {choice && expanded && <OptionsEditor param={param} update={update} />}
  </div>
}

export function RuleParamsEditor({ params, onChange }: { params: DiscoveryParam[]; onChange: (next: DiscoveryParam[]) => void }) {
  const section = useRef<HTMLDivElement>(null)
  // Keys survive typing and deletion of a preceding card. They never enter the rule JSON.
  const [ids, setIds] = useState(() => params.map((_, i) => i))
  function add() {
    const name = unused('param', params.map(p => p.name))
    setIds([...ids, (ids.at(-1) ?? -1) + 1])
    onChange([...params, { name, label: '', type: 'text', default: '' }])
    requestAnimationFrame(() => section.current?.querySelector<HTMLInputElement>('.dr-param-card:last-child input[name=name]')?.select())
  }
  return <div ref={section} className="dr-param-section">
    <div className="dr-param-head">
      <strong>{t('paramsTitle')}</strong><span className="dr-count">{params.length}</span>
      <button type="button" className="dr-btn small" disabled={params.length >= 20} onClick={add}><IconPlus size={14} />{t('addParam')}</button>
    </div>
    {params.map((param, i) => <ParamCard key={ids[i]} param={param} otherNames={params.filter((_, j) => j !== i).map(p => p.name)}
      update={patch => onChange(params.map((p, j) => i === j ? { ...p, ...patch } : p))}
      remove={() => { setIds(ids.filter((_, j) => j !== i)); onChange(params.filter((_, j) => j !== i)) }} />)}
  </div>
}
