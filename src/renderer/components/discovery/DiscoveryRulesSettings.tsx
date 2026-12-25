import { useEffect, useRef, useState } from 'react'
import { IconChevronRight, IconFileImport, IconHistory, IconPlus } from '@tabler/icons-react'
import type { DiscoveryRule, DiscoveryRuleFocus } from '../../../shared/discovery'
import { newDiscoveryRule } from '../../../shared/discovery-presets'
import { discoveryT as t } from '../../messages/discovery'
import { ruleT as rt } from '../../messages/discoveryRules'
import { shellT } from '../../messages/shell'
import { useLocale } from '../../use-locale'
import { toast } from '../common/Toast'
import { Modal } from '../Modal'
import { DiscoveryIcon } from './DiscoveryIcon'
import { RuleEditor } from './RuleEditor'
import { RuleLogsDrawer, RuleManager } from './RuleManager'
import { useDiscovery } from './state'
import './rules-settings.css'

type Editing = { rule: DiscoveryRule; focus?: DiscoveryRuleFocus; creating: boolean }

/** Settings → Integrations → Discovery rules. Reuses the full rule manager and editor. */
export function DiscoveryRulesSettings() {
  const locale = useLocale()
  const { state, error, mutate, reload } = useDiscovery(true)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  const [logsOpen, setLogsOpen] = useState(false)
  const importTimer = useRef(0)
  useEffect(() => () => window.clearTimeout(importTimer.current), [])

  const choose = (rule: DiscoveryRule, focus?: DiscoveryRuleFocus) => {
    setNewOpen(false)
    setEditing({ rule, focus, creating: !state.rules.some(r => r.id === rule.id) })
  }
  const addBlank = () => {
    const blank = newDiscoveryRule()
    let n = 1
    while (state.rules.some(r => r.id === blank.id)) blank.id = `custom-${n++}`
    choose(blank)
  }
  const startImport = () => {
    setNewOpen(false)
    importTimer.current = window.setTimeout(() => {
      document.querySelector<HTMLInputElement>('.settings-discovery-rules input[type=file]')?.click()
    }, 0)
  }
  async function save(rule: DiscoveryRule) {
    if (editing?.creating && state.rules.some(r => r.id === rule.id)) throw new Error(t('duplicate'))
    if (!editing?.creating && rule.id !== editing?.rule.id) throw new Error(t('duplicate'))
    await mutate({ type: 'saveRule', rule })
    setEditing(null)
    toast(t('changed'))
  }

  return <>
    <div className="settings-rules-head">
      <h4>{shellT('discoveryRules')}</h4>
      <div className="settings-rules-actions">
        <button type="button" className="dr-btn" onClick={() => setLogsOpen(true)}><IconHistory size={16} />{rt('logs')}</button>
        <button type="button" className="dr-btn" onClick={startImport}><IconFileImport size={16} />{rt('import')}</button>
        <button type="button" className="dr-btn primary" onClick={() => setNewOpen(true)}><IconPlus size={16} />{rt('addRule')}</button>
      </div>
    </div>
    <p className="set-hint settings-rules-hint">{t('rulesSettingsHint')}</p>
    {error ? (
      <div className="settings-rules-error" role="alert">{error}
        <button className="set-btn" onClick={() => void reload()}>{t('retry')}</button>
      </div>
    ) : !state.rules.length ? (
      <p className="set-hint">{t('rulesLoading')}</p>
    ) : (
      <div className="settings-discovery-rules">
        <RuleManager state={state} mutate={mutate} onEdit={choose} onNew={() => setNewOpen(true)} />
      </div>
    )}
    {newOpen && <Modal open title={t('new')} width={460} onClose={() => setNewOpen(false)}>
      <div className="discovery-templates">
        <button onClick={addBlank}><IconPlus size={17} /><span className="discovery-template-label">{t('create')}</span><IconChevronRight size={16} /></button>
        <button onClick={startImport}><IconFileImport size={17} /><span className="discovery-template-label">{t('importRule')}</span><IconChevronRight size={16} /></button>
        <small>{t('builtin')}</small>
        {state.rules.filter(r => ['apple', 'github', 'play', 'red'].includes(r.id)).map(r => (
          <button key={r.id} onClick={() => choose(r)}>
            <DiscoveryIcon source={r.id} icon={r.icon} />
            <span className="discovery-template-label">{r.id === 'red' && locale === 'en' ? 'Xiaohongshu' : r.name}</span>
            <IconChevronRight size={16} />
          </button>
        ))}
      </div>
    </Modal>}
    {editing && <RuleEditor {...editing} items={state.items.filter(item => item.src === editing.rule.id)} onClose={() => setEditing(null)} onSave={save} />}
    <RuleLogsDrawer state={state} open={logsOpen} onClose={() => setLogsOpen(false)} />
  </>
}
