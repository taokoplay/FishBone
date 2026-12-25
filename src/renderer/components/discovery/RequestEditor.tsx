import { useEffect, useMemo, useRef, useState } from 'react'
import { IconAlertCircle, IconArrowBackUp, IconArrowLeft, IconBraces, IconCheck, IconChevronLeft, IconChevronRight, IconPlus, IconSwitchHorizontal, IconTrash } from '@tabler/icons-react'
import type { DiscoveryRequest } from '../../../shared/discovery'
import { buildRequestPlan, checkData, cleanRequest, readMapped } from '../../../shared/discovery-engine'
import { editorT as t } from '../../messages/discoveryEditors'
import { Select } from '../common/Select'
import { Modal } from '../Modal'
import './editors.css'

interface RequestEditorProps {
  request: DiscoveryRequest
  domain: string
  vars: Record<string, unknown>
  paramNames?: string[]
  title: string
  onApply: (request: DiscoveryRequest) => void
  onClose: () => void
  inline?: boolean
}

type Pair = { name: string; value: string; original?: unknown }
type Paging = Required<NonNullable<DiscoveryRequest['pagination']>>
type Auth = NonNullable<DiscoveryRequest['auth']>
const tabs = ['query', 'headers', 'body', 'paging'] as const
const modes: Paging['kind'][] = ['none', 'page', 'offset', 'cursor', 'link']
const authModes: Auth[] = ['none', 'bearer', 'oauth2', 'apiKey']
const json = (value: unknown) => JSON.stringify(value, null, 2)

function parseObject(text: string, name: string): Record<string, unknown> {
  try {
    const value = JSON.parse(text.trim() || '{}')
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch { /* Do not echo fragments of private input in a JSON error. */ }
  throw Error(t('invalidObject', { name }))
}

function trialVariables(vars: Record<string, unknown>) {
  const [owner, repo] = String(vars.id ?? '').split('/')
  const data = { id: 'demo', owner: repo ? owner : 'demo', repo: repo || 'notes', keyword: 'design', country: 'us',
    category: '', account: 'demo', detail: { authorId: 42, userId: 42 }, ...vars }
  return JSON.stringify(data, (key, value) => {
    // Drop sensitive entries before they reach the preview, even in nested samples.
    if (key) {
      try { checkData({ [key]: value && typeof value === 'object' ? {} : value }, 'sample') } catch { return undefined }
    }
    return value
  }, 2)
}

function pairs(data: Record<string, unknown> = {}): Pair[] {
  const rows = Object.entries(data).map(([name, original]) => ({
    name, original, value: typeof original === 'string' ? original : JSON.stringify(original),
  }))
  return rows.length ? rows : [{ name: '', value: '' }]
}

function collect(rows: Pair[], part: 'headers' | 'query') {
  const entries = new Map<string, unknown>()
  rows.forEach(({ name, original, value }, index) => {
    const key = name.trim()
    if (!key && !value) return
    if (!key || entries.has(key)) throw Error(t('invalidPair', { name: t(part === 'headers' ? 'headerName' : 'queryName'), n: index + 1 }))
    // Leave imported arrays, booleans, numbers and objects intact unless edited.
    entries.set(key, typeof original !== 'string' && value === JSON.stringify(original) ? original : value)
  })
  return Object.fromEntries(entries)
}

function newDraft(request: DiscoveryRequest) {
  const auth = request.auth ?? 'none'
  return {
    method: request.method, path: request.path, auth,
    credential: auth === 'none' ? '' : request.credential ?? '', dependsOn: request.dependsOn ?? '',
    headers: pairs(request.headers), query: pairs(request.query), body: json(request.body ?? {}),
    pagination: { ...cleanRequest({ pagination: { kind: request.pagination?.kind } }).pagination, ...request.pagination },
  }
}

function nextLink(domain: string, value: unknown) {
  try {
    const target = new URL(String(value), `https://${domain}`)
    if (target.origin === `https://${domain.toLowerCase()}` && !target.username && !target.password && !target.hash) {
      return target.pathname + target.search
    }
  } catch { /* Use a uniform error that does not include the URL. */ }
  throw Error(t('invalidLink'))
}

function preview(domain: string, draft: ReturnType<typeof newDraft>, page: number, text: string) {
  try {
    const { query, headers, body, ...settings } = draft
    const request = cleanRequest({
      ...settings, query: collect(query, 'query'), headers: collect(headers, 'headers'), body: parseObject(body, t('body')),
    })
    const vars = parseObject(text, t('variables'))
    checkData(vars, 'sample')
    const { kind, size, nextPath } = request.pagination
    let note = t('perPage', { n: size })
    let simulated: DiscoveryRequest = request
    if (kind !== 'none') {
      const offset = (page - 1) * size
      Object.assign(vars, { page, offset, limit: size })
      const step = page === 2 && nextPath ? readMapped(vars, nextPath) : undefined
      if (page > 1 && kind === 'cursor') {
        vars.cursor = step ?? `cursor_${offset}`
        note = step == null ? t('mockCursor') : t('fromCursor', { path: nextPath })
      } else if (page > 1 && kind === 'link') {
        note = step ? t('fromLink', { path: nextPath }) : t('mockLink')
        if (step) simulated = { ...request, path: nextLink(domain, step), query: {}, pagination: { kind: 'none' } }
      }
    }
    // Only the validated template is applied. Page variables and next links are transient.
    return { request, plan: buildRequestPlan(domain, simulated, vars), note }
  } catch (error) {
    return { error: error instanceof Error ? error.message : t('failed') }
  }
}

function PageFields({ paging, update }: { paging: Paging; update: (next: Paging) => void }) {
  const { kind, size, pageKey, sizeKey, nextPath } = paging
  return <>
    <div className="dse-grid">
      <label>{t('pagingKind')}<Select aria-label={t('pagingKind')} value={kind}
        options={modes.map(key => ({ value: key, label: t(key === 'none' ? 'noPaging' : key) }))}
        onChange={value => update({ ...cleanRequest({ pagination: { kind: value } }).pagination, size })} menuWidth={140} align="left" menuClassName="project-modal-menu" /></label>
      {kind !== 'none' && <label>{t('pageSize')}<input type="number" min="1" max="1000" value={size || ''} placeholder="20"
        onChange={e => update({ ...paging, size: Number(e.target.value) })} /></label>}
    </div>
    {kind !== 'none' && <div className="dse-grid">
      <label>{t('pageKey')}<input value={pageKey} onChange={e => update({ ...paging, pageKey: e.target.value })} /></label>
      <label>{t('sizeKey')}<input value={sizeKey} onChange={e => update({ ...paging, sizeKey: e.target.value })} /></label>
    </div>}
    {(kind === 'link' || kind === 'cursor') && <label>{t(kind === 'link' ? 'nextLink' : 'nextCursor')}
      <input value={nextPath} placeholder={kind === 'cursor' ? 'data.nextCursor' : 'links.next'}
        onChange={e => update({ ...paging, nextPath: e.target.value })} />
    </label>}
  </>
}

function PairFields({ header, rows, update }: { header: boolean; rows: Pair[]; update: (rows: Pair[]) => void }) {
  const name = t(header ? 'headerName' : 'queryName')
  const value = t(header ? 'headerValue' : 'queryValue')
  const box = useRef<HTMLDivElement>(null)
  const edit = (i: number, patch: Partial<Pair>) => update(rows.map((row, n) => i === n ? { ...row, ...patch } : row))
  return <div ref={box}>
    <div className="dse-pair dse-sub"><span>{name}</span><span>{t('value')}</span></div>
    {rows.map((row, i) => {
      const remove = t(header ? 'removeHeader' : 'removeQuery', { n: i + 1 })
      return <div key={i} className="dse-pair">
        <input className="dse-code" aria-label={`${name} ${i + 1}`} value={row.name} placeholder={header ? 'Accept' : 'q'}
          onChange={e => edit(i, { name: e.target.value })} />
        <input className="dse-code" aria-label={`${value} ${i + 1}`} value={row.value} placeholder={header ? 'application/json' : '{keyword}'}
          autoComplete="off" onChange={e => edit(i, { value: e.target.value })} />
        <button className="dse-icon dse-remove" title={remove} aria-label={remove} onClick={() => update(rows.filter((_, n) => n !== i))}>
          <IconTrash size={15} />
        </button>
      </div>
    })}
    <button className="dse-link" onClick={() => {
      update([...rows, { name: '', value: '' }])
      requestAnimationFrame(() => box.current?.querySelectorAll<HTMLInputElement>('.dse-pair input:first-child')[rows.length]?.focus())
    }}><IconPlus size={14} />{t(header ? 'addHeader' : 'addQuery')}</button>
  </div>
}

function PreviewPairs({ title, entries }: { title: string; entries: [string, string][] }) {
  return entries.length ? <>
    <h4>{title}</h4>
    {entries.map(([key, value], i) => <div className="dse-hit dse-code" key={i}><span>{key}</span><span>{value}</span></div>)}
  </> : null
}

export function RequestEditor({ request, domain, vars, paramNames = [], title, onApply, onClose, inline = false }: RequestEditorProps) {
  const [customVars, setCustomVars] = useState<string>()
  const text = useMemo(() => customVars ?? trialVariables(vars), [customVars, vars])
  const [draft, setDraft] = useState(() => newDraft(request))
  const [tab, setTab] = useState<typeof tabs[number]>('query')
  const [page, setPage] = useState(1)
  const path = useRef<HTMLInputElement>(null)
  const trial = useMemo(() => preview(domain, draft, page, text), [domain, draft, page, text])
  const { plan } = trial
  const url = plan && new URL(plan.url)
  const get = draft.method === 'GET'
  const inherited = !draft.path.trim()
  const placeholders = ['id', 'owner', 'repo', 'keyword', ...paramNames, 'category', 'limit', 'page', 'offset', 'cursor', 'account', ...(draft.dependsOn ? ['dependency', draft.dependsOn] : ['detail.authorId'])]
  const incomingKey = JSON.stringify(request)
  const normalizedKey = useMemo(() => { try { return JSON.stringify(cleanRequest(request)) } catch { return '' } }, [request])
  const lastSent = useRef('')
  const skipAutoApply = useRef(false)

  useEffect(() => {
    if (!inline || incomingKey === lastSent.current) return
    lastSent.current = incomingKey
    skipAutoApply.current = true
    setDraft(newDraft(request))
    setPage(1)
  }, [inline, incomingKey, request])

  useEffect(() => {
    if (!inline || !trial.request) return
    if (skipAutoApply.current) { skipAutoApply.current = false; return }
    const next = JSON.stringify(trial.request)
    if (next === incomingKey || next === normalizedKey) return
    lastSent.current = next
    onApply(trial.request)
  }, [inline, trial, incomingKey, normalizedKey, onApply])

  function update(changes: Partial<typeof draft>) {
    setDraft({ ...draft, ...changes })
    setPage(1)
  }
  function insert(token: string) {
    const input = path.current
    if (!input) return
    input.setRangeText(token, input.selectionStart ?? 0, input.selectionEnd ?? 0, 'end')
    update({ path: input.value })
    input.focus()
  }
  const form = <>
    <div className="dse-form" spellCheck={false}>
      <div className="dse-bar"><strong>{t('address')}</strong><span className="dse-truncate dse-code">{domain}</span></div>
      <div className="dse-grid dse-target">
        <label>{t('method')}<Select aria-label={t('method')} value={draft.method}
          options={[{ value: 'GET', label: 'GET' }, { value: 'POST', label: 'POST' }]}
          onChange={value => update({ method: value as DiscoveryRequest['method'] })} menuWidth={120} align="left" menuClassName="project-modal-menu" /></label>
        <label>{t('relative')}<input ref={path} className="dse-code" value={draft.path} autoFocus={!inline} autoComplete="off"
          placeholder={t('inherit')} onChange={e => update({ path: e.target.value })} /></label>
      </div>
      <div className="dse-tokens">
        {[...new Set(placeholders)].map(key => {
          const token = `{${key}}`
          return <button key={key} className="dse-code" title={t('insert', { token })} onClick={() => insert(token)}>{token}</button>
        })}
      </div>
      <div className="dse-grid">
        <label>{t('auth')}<Select aria-label={t('auth')} value={draft.auth}
          options={authModes.map(key => ({ value: key, label: { none: t('noAuth'), bearer: 'Bearer', oauth2: 'OAuth 2.0', apiKey: 'API Key' }[key] }))}
          onChange={value => {
            const auth = value as Auth
            update({ auth, credential: auth === 'none' ? '' : draft.credential })
          }} menuWidth={140} align="left" menuClassName="project-modal-menu" /></label>
        <label>{t('credential')}<input autoComplete="off" disabled={draft.auth === 'none'} value={draft.credential}
          placeholder={t(draft.auth === 'none' ? 'noCredential' : 'aliasExample')} onChange={e => update({ credential: e.target.value })} /></label>
      </div>
      <label>{t('dependsOn')}<input className="dse-code" value={draft.dependsOn} placeholder={t('optional')}
        onChange={e => update({ dependsOn: e.target.value })} /></label>
      <nav className="project-modal-bar">
        <div className="task-tabs project-modal-tabs" role="tablist" aria-label={t('params')}>
          {tabs.map((key, i) => <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''}
            tabIndex={tab === key ? 0 : -1} onClick={() => setTab(key)} onKeyDown={e => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
              e.preventDefault()
              const next = (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
              setTab(tabs[next])
              e.currentTarget.parentElement?.querySelectorAll('button')[next].focus()
            }}>{['Query', 'Headers', 'Body', t('paging')][i]}</button>)}
        </div>
      </nav>
      <div role="tabpanel">
        {tab === 'paging' ? <PageFields paging={draft.pagination} update={pagination => update({ pagination })} /> : tab === 'body' ? <>
          <div className="dse-bar">
            <span className="dse-sub">{t('body')} · JSON</span>
            <div className="dse-line">
              <button className="dse-link" onClick={() => update({ body: '{}' })}><IconTrash size={14} />{t('clear')}</button>
              {get ? <button className="dse-link" onClick={() => update({ method: 'POST' })}><IconSwitchHorizontal size={14} />{t('post')}</button> :
                <button className="dse-link" onClick={() => {
                  try { update({ body: json(parseObject(draft.body, t('body'))) }) } catch { /* Already displayed in preview. */ }
                }}><IconBraces size={14} />{t('format')}</button>}
            </div>
          </div>
          <textarea value={draft.body} aria-label={`${t('body')} JSON`} autoComplete="off" readOnly={get}
            onChange={e => update({ body: e.target.value })} />
        </> : <PairFields header={tab === 'headers'} rows={draft[tab]} update={rows => update({ [tab]: rows })} />}
      </div>
    </div>
  </>
  const sample = <>
    <div className="dse-sample">
      <div className="dse-bar">
        <strong>{t('variables')}</strong>
        <div className="dse-line"><small>{t('offline')}</small>
          <button className="dse-icon" title={t('resetVars')} aria-label={t('resetVars')} onClick={() => { setCustomVars(undefined); setPage(1) }}>
            <IconArrowBackUp size={15} />
          </button>
        </div>
      </div>
      <textarea aria-label={`${t('variables')} JSON`} spellCheck={false} autoComplete="off" value={text}
        onChange={e => { setCustomVars(e.target.value); setPage(1) }} />
      <div className="dse-bar"><strong>{t('preview')}</strong><span className="dse-sub">{t('local')}</span></div>
      {plan && url ? <div className="dse-url dse-code">
        <b>{plan.method}</b> {inherited && url.pathname === '/' ? t('inherited') : plan.url}
      </div> : <div className="dse-error" role="alert"><IconAlertCircle size={16} />{trial.error}</div>}
      {draft.pagination.kind !== 'none' && <div className="dse-line dse-steps">
        <button className="dse-icon" title={t('previousPage')} aria-label={t('previousPage')} disabled={page === 1}
          onClick={() => setPage(page - 1)}><IconChevronLeft size={16} /></button>
        {t('pageNum', { n: page })}
        <button className="dse-icon" title={t('nextPage')} aria-label={t('nextPage')} disabled={!plan}
          onClick={() => setPage(page + 1)}><IconChevronRight size={16} /></button>
        <span className="dse-sub">{trial.note}</span>
      </div>}
      {plan && url && <>
        <PreviewPairs title="Query" entries={[...url.searchParams]} />
        <PreviewPairs title="Headers" entries={Object.entries(plan.headers)} />
        {plan.body && <><h4>Body</h4><pre className="dse-code">{json(plan.body)}</pre></>}
      </>}
    </div>
  </>
  if (inline) return <div className="dse dse-request dse-request-inline" spellCheck={false}>
    {form}
    <div className="dse-request-inline-status"><span role="status" className={plan ? 'dse-sub' : 'dse-error'}>{trial.error || t(inherited ? 'inherited' : 'valid')}</span></div>
  </div>


  return <Modal open width={988} fixedHeight={720} className="dse dse-request" onClose={onClose}
    title={<header className="dse-head">
      <button className="dse-icon" title={t('back')} aria-label={t('back')} onClick={onClose}><IconArrowLeft size={16} /></button>
      <span className="dse-truncate">{title || domain}</span> / <h3>{t('request')}</h3>
    </header>}
    footer={<>
      <span role="status" className={plan ? 'dse-sub' : 'dse-error'}>{trial.error || t(inherited ? 'inherited' : 'valid')}</span>
      <button className="dse-btn" onClick={onClose}>{t('cancel')}</button>
      <button className="btn-primary" disabled={!plan} onClick={() => trial.request && onApply(trial.request)}>
        <IconCheck size={16} />{t('applyRequest')}
      </button>
    </>}>
    {form}
    {sample}
  </Modal>
}
