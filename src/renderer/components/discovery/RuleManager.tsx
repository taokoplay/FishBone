import { useEffect, useRef, useState } from 'react'
import { IconArrowBackUp, IconCheck, IconDownload, IconFileImport, IconHistory, IconPlus, IconSearch, IconTrash, IconX } from '@tabler/icons-react'
import type { DiscoveryAction, DiscoveryMutate, DiscoveryRule, DiscoveryRuleFocus, DiscoveryState } from '../../../shared/discovery'
import { normalizeRule } from '../../../shared/discovery-engine'
import { getLocale } from '../../i18n'
import { intervalKey, ruleT as t } from '../../messages/discoveryRules'
import { RowMenu } from '../common/RowMenu'
import { GroupedStatsTable, type GroupedColumn, type GroupedRow } from '../common/GroupedStatsTable'
import { DrawerShell } from '../common/DrawerShell'
import { useDrawerResize } from '../common/useDrawerResize'
import { useDrawerTabReporter } from '../common/DrawerTabContext'
import { useDrawerOutsideClose } from '../common/useDrawerOutsideClose'
import { confirmDialog } from '../common/confirm'
import { DiscoveryIcon } from './DiscoveryIcon'
import './rules.css'

interface RuleManagerProps {
  state: DiscoveryState
  mutate: DiscoveryMutate
  onEdit: (rule: DiscoveryRule, focus?: DiscoveryRuleFocus) => void
  onNew: () => void
}

function download(rule: DiscoveryRule) {
  const blob = new Blob([JSON.stringify(rule, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = `${rule.id}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}


export function RuleLogsDrawer({ state, open, onClose }: { state: DiscoveryState; open: boolean; onClose: () => void }) {
  const { width, resizing, startResize } = useDrawerResize({ storageKey: 'fb.discoveryRuleLogsWidth', defaultWidth: 440 })
  useDrawerTabReporter(open ? { label: t('logs'), pushContent: true, close: onClose } : null, width)
  useDrawerOutsideClose(open ? onClose : () => {})
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      if (!document.querySelector('.overlay, [data-popover], .ins-lightbox')) { event.preventDefault(); onClose() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return <DrawerShell width={width} resizing={resizing} onResizeStart={startResize} className="dr-logs-drawer">
    <header className="dr-logs-head">
      <h2><IconHistory size={18} />{t('logs')}<span className="dr-count">{state.logs.length}</span></h2>
      <button type="button" className="dr-icon" title={t('close')} aria-label={t('close')} onClick={onClose}><IconX size={16} /></button>
    </header>
    <div className="dr-logs-body">
      {!state.logs.length && <div className="dr-empty">{t('noLogs')}</div>}
      {state.logs.map((log, i) => <div key={i} className="dr-log">
        {log.ok ? <IconCheck className="dr-success" size={16} /> : <IconX className="dr-error" size={16} />}
        <b>{state.rules.find(r => r.id === log.source)?.name ?? log.source}</b>
        <span>{log.status}</span><time>{new Date(log.at).toLocaleString(getLocale())}</time>
      </div>)}
    </div>
  </DrawerShell>
}

export function RuleManager({ state, mutate, onEdit, onNew }: RuleManagerProps) {
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'on' | 'off'>('all')
  const [logsOpen, setLogsOpen] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const visible = state.rules.filter(r =>
    (filter === 'all' || r.enabled === (filter === 'on')) &&
    `${r.name} ${r.domain} ${r.id} ${r.apiDomain}`.toLowerCase().includes(query.trim().toLowerCase()))

  async function update(action: DiscoveryAction) {
    setError('')
    setBusy(true)
    try { await mutate(action) }
    catch (e) { setError(e instanceof Error ? e.message : t('failed')) }
    finally { setBusy(false) }
  }

  async function importFile(file: File) {
    setError('')
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error(t('tooLarge'))
      const rule = normalizeRule(JSON.parse(await file.text()))
      const existing = state.rules.find(r => r.id === rule.id)
      if (existing && !await confirmDialog({
        title: t('duplicate', { id: rule.id }), message: t('replace', { name: existing.name }), confirmLabel: t('review'),
      })) return
      onEdit(rule)
    } catch (e) {
      setError(e instanceof SyntaxError ? t('badJson') : e instanceof Error ? e.message : t('failed'))
    }
  }

  const columns: GroupedColumn[] = [
    { key: 'source', label: t('sourceName'), width: 'minmax(168px, 2.2fr)', align: 'left' },
    { key: 'enabled', label: t('enabled'), width: 'minmax(108px, 1fr)', align: 'left' },
    { key: 'version', label: t('version'), width: '74px', align: 'left' },
    { key: 'interval', label: t('interval'), width: '88px', align: 'left' },
    { key: 'actions', label: t('actions'), width: '140px', align: 'right' },
  ]

  return <main className="dr-manager">
    <header className="dr-bar">
      <h1>{t('manage')}<span className="dr-count">{state.rules.length}</span></h1>
      <input type="file" ref={input} hidden accept=".json,application/json" onChange={event => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (file) void importFile(file)
      }} />
      <button className="dr-btn" onClick={() => setLogsOpen(true)}><IconHistory size={16} />{t('logs')}</button>
      <button className="dr-btn" onClick={() => input.current?.click()}><IconFileImport size={16} />{t('import')}</button>
      <button className="dr-btn primary" onClick={onNew}><IconPlus size={16} />{t('addRule')}</button>
    </header>
    <div className="dr-bar dr-toolbar">
      <div className="task-tabs">
        {(['all', 'on', 'off'] as const).map(key => <button key={key} className={key === filter ? 'active' : ''}
          aria-pressed={key === filter} onClick={() => setFilter(key)}>{t(key)}</button>)}
      </div>
      <label className="dr-search"><IconSearch size={16} />
        <input type="search" aria-label={t('search')} placeholder={t('search')} value={query} onChange={e => setQuery(e.target.value)} />
      </label>
    </div>
    {error && <div role="alert" className="dr-error">{error}</div>}
    <div className="dr-scroll">
      {visible.length ? <GroupedStatsTable
        className="dr-rules-table dash-code-repos"
        columns={columns}
        separatorsBefore={['enabled', 'actions']}
        rows={visible.map(rule => ({
          key: rule.id,
          className: 'dr-rule-row',
          cells: {
            source: <button type="button" className="dr-source hname" onClick={() => onEdit(rule)}>
              <DiscoveryIcon source={rule.id} icon={rule.icon} size={26} />
              <span className="dash-code-cell-name"><b>{rule.name}</b><span className="dash-code-branch"><em>{rule.domain}</em></span></span>
            </button>,
            enabled: <div className="dr-bar dr-capacity">
              {(['charts', 'tabs'] as const).map(section => <button className="dr-count" key={section} onClick={() => onEdit(rule, { section })}>
                {t(section)} {rule[section].filter(item => item.enabled).length}
              </button>)}
            </div>,
            version: <code>{rule.version}</code>,
            interval: t(intervalKey(rule.interval)),
            actions: <div className="dr-bar dr-controls">
              <button role="switch" className="dr-switch" aria-label={rule.name} title={t(rule.enabled ? 'disable' : 'enable', { name: rule.name })}
                aria-checked={rule.enabled} disabled={busy} onClick={() => update({ type: 'toggleRule', id: rule.id, enabled: !rule.enabled })} />
              <button className="dr-btn small" onClick={() => onEdit(rule)}>{t('edit')}</button>
              <RowMenu title={t('actions')} items={[
                { label: t('export'), icon: <IconDownload size={15} />, onSelect: () => download(rule) },
                { label: t('rollback'), icon: <IconArrowBackUp size={15} />, confirmLabel: t('rollbackConfirm'),
                  disabled: busy || !state.rollbackIds.includes(rule.id), onSelect: () => update({ type: 'rollbackRule', id: rule.id }) },
                { label: t('removeRule'), icon: <IconTrash size={15} />, confirmLabel: t('confirmRemove'), danger: true,
                  separatorBefore: true, disabled: busy, onSelect: () => update({ type: 'removeRule', id: rule.id }) },
              ]} />
            </div>,
          },
        }))}
        ariaLabel={t('manage')}
      /> : <div className="dr-empty">{t('noMatches')}
        {(query || filter !== 'all') && <button className="dr-btn" onClick={() => { setFilter('all'); setQuery('') }}>{t('clear')}</button>}
      </div>}
    </div>
    <RuleLogsDrawer state={state} open={logsOpen} onClose={() => setLogsOpen(false)} />
  </main>
}
