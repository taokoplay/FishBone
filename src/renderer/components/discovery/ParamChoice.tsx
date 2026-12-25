import { useRef, useState } from 'react'
import { IconCheck, IconChevronDown } from '@tabler/icons-react'
import type { DiscoveryParam, DiscoveryParamOption } from '../../../shared/discovery'
import { getLocale } from '../../i18n'
import { ruleT as t } from '../../messages/discoveryRules'
import { taskT } from '../../messages/tasks'
import { Popover } from '../common/Popover'
import { Select, type SelectOption } from '../common/Select'

function displayOptions(options: DiscoveryParamOption[], showValues: boolean): SelectOption[] {
  const english = getLocale() === 'en'
  return [...options].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)).map(({ value, label, labelEn }) => {
    const name = english ? labelEn || label : label || labelEn
    return { value, label: showValues && name && name !== value ? `${name} · ${value}` : name || value }
  })
}

function MultiChoice({ id, options, selected, onChange }: {
  id: string; options: SelectOption[]; selected: string[]; onChange: (values: string[]) => void
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const label = selected.map(value => options.find(o => o.value === value)?.label ?? value).join(', ')
  const matches = options.filter(o => o.label.toLowerCase().includes(query.trim().toLowerCase()))
  return <div className="set-select-wrap" onKeyDown={event => {
    if (!open || event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.stopPropagation()
    setOpen(false)
    trigger.current?.focus()
  }}>
    <button type="button" id={id} ref={trigger} aria-expanded={open} aria-haspopup="listbox" title={label}
      className={`set-select${open ? ' open' : ''}${label ? '' : ' is-empty'}`} onClick={() => { setQuery(''); setOpen(!open) }}>
      <span className="set-select-label">{label || t('unset')}</span><IconChevronDown size={13} />
    </button>
    <Popover open={open} anchor={trigger.current} minWidth={240} maxHeight={320} onOutsideClick={() => setOpen(false)}
      className="set-select-popover set-select-searchable project-modal-menu dr-param-multi-menu">
      <input className="set-select-search" autoFocus aria-label={taskT('search')} placeholder={taskT('search')} value={query}
        onChange={e => setQuery(e.target.value)} />
      <div className="set-select-options" key={query} role="listbox" aria-labelledby={id} aria-multiselectable="true">
        {open && matches.map(({ value, label }) => {
          const checked = selected.includes(value)
          return <button key={value} type="button" role="option" aria-selected={checked} data-value={value}
            className={`menu-item${checked ? ' selected' : ''}`} onClick={() => onChange(checked ? selected.filter(v => v !== value) : [...selected, value])}>
            <span className="set-select-option">{label}</span>{checked && <IconCheck size={14} />}
          </button>
        })}
        {!matches.length && <div className="set-select-empty">{taskT('noMatches')}</div>}
      </div>
    </Popover>
  </div>
}

export function ParamChoice({ id, param, value, showValues = false, onChange }: {
  id: string; param: DiscoveryParam; value?: string | string[]; showValues?: boolean; onChange: (next: string | string[]) => void
}) {
  const options = displayOptions(param.options ?? [], showValues)
  return param.type === 'multi-select'
    ? <MultiChoice id={id} options={options} selected={Array.isArray(value) ? value : []} onChange={onChange} />
    : <Select id={id} searchable align="left" menuClassName="project-modal-menu"
        value={typeof value === 'string' && value ? value : options[0]?.value ?? ''} options={options} onChange={onChange} />
}
