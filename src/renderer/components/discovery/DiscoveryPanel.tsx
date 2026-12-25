import { useEffect, useState } from 'react'
import { IconChevronRight, IconFileImport, IconPlus } from '@tabler/icons-react'
import type { DiscoveryBrowserProps, DiscoveryItem, DiscoveryRule, DiscoveryRuleFocus, DiscoveryView } from '../../../shared/discovery'
import { newDiscoveryRule } from '../../../shared/discovery-presets'
import { discoveryT as t } from '../../messages/discovery'
import { useLocale } from '../../use-locale'
import { toast } from '../common/Toast'
import { Modal } from '../Modal'
import { ImportAppModal } from '../collections/saved-apps/ImportAppModal'
import { clearSavedAppsCountryPreference, openAllSaved, openRankings, savedAppsCountryParam, savedAppsRuleCountry } from '../collections/saved-apps/store'
import { DiscoverySidebar } from './DiscoverySidebar'
import { DiscoveryBrowser } from './DiscoveryBrowser'
import { DiscoveryDrawer } from './DiscoveryDrawer'
import { DiscoveryIcon } from './DiscoveryIcon'
import { AppleDiscoveryDrawer } from './AppleWorkspace'
import { AddDiscovery } from './AddDiscovery'
import { RuleEditor } from './RuleEditor'
import { RuleManager } from './RuleManager'
import { useDiscovery } from './state'
import { AccountControl } from './AccountControl'
import './discovery.css'

type Editing = {rule: DiscoveryRule; focus?: DiscoveryRuleFocus; creating: boolean}
type Popup = 'new' | 'add' | 'apple' | null

/** The rail and body live in separate slots of the desktop shell. */
export function useDiscoveryWorkspace(active:boolean) {
  const locale = useLocale()
  const { state, view, setView, error, query, mutate, refresh, reload, paramValues, selectParam, accountState, saveAccount, loginAccount, removeAccount, selectAccount } = useDiscovery(active)
  const [detail,setDetail] = useState<DiscoveryItem | null>(null)
  const [popup,setPopup] = useState<Popup>(null)
  const [editing,setEditing] = useState<Editing | null>(null)
  const [importing,setImporting] = useState(false)
  const [appleItems,setAppleItems] = useState<Awaited<ReturnType<NonNullable<Window['desktopApi']>['savedApps']['list']>>>([])
  const appleRule=state.rules.find(rule=>rule.id==='apple')
  const countryParam=savedAppsCountryParam(appleRule)
  // 在规则管理页关闭记忆时同步清除，避免再开启时旧值复活。
  const forgetCountry=!!countryParam && !countryParam.persist
  useEffect(()=>{ if(active&&forgetCountry)clearSavedAppsCountryPreference() },[active,forgetCountry])
  useEffect(() => {
    if(!active){setDetail(null);setPopup(null);setEditing(null);setImporting(false)}
  }, [active])
  useEffect(() => {
    if(!active||!importing||view.kind!=='rules')return
    setImporting(false)
    document.querySelector<HTMLInputElement>('.dr-manager input[type=file]')?.click()
  }, [importing,active,view.kind])
  function onView(next:DiscoveryView) {
    if(next.kind==='source'&&next.id==='apple')openRankings()
    setPopup(null); setEditing(null); setDetail(null); setView(next)
  }
  function openApple(){onView({kind:'source',id:'apple'});openAllSaved()}
  if(!active)return {sidebar:null,content:null,openApple}
  const onNewRule = () => setPopup('new')
  const onRule = (rule:DiscoveryRule,focus?:DiscoveryRuleFocus) => {
    setPopup(null)
    setEditing({rule,focus,creating:!state.rules.some(x=>x.id===rule.id)})
  }
  const onOpen = (item:DiscoveryItem) => {
    // 收藏专辑不是笔记：点击专辑卡片直接打开小红书专辑页，避免把它送进笔记详情接口。
    if(item.src==='red'&&item.extra?.some(field=>field.key==='albumId')&&item.url){
      void window.desktopApi.app.openUrl(item.url).catch(()=>toast(t('failed')))
      return
    }
    setPopup(null);setDetail(item)
    if(state.events.some(event=>event.uid===item.uid&&!event.read))void mutate({type:'read',uid:item.uid}).catch(()=>{})
  }
  const onSave = async (rule:DiscoveryRule) => {
    if(editing?.creating&&state.rules.some(r=>r.id===rule.id))throw new Error(t('duplicate'))
    if(!editing?.creating&&rule.id!==editing?.rule.id)throw new Error(t('duplicate'))
    await mutate({type:'saveRule',rule})
    setEditing(null);toast(t('changed'))
    if(editing?.creating)onView(rule.enabled?{kind:'source',id:rule.id}:{kind:'rules'})
  }
  const onApple = async () => {
    try {
      if(!appleRule?.enabled){toast(t('disabled'));return}
      const items=await window.desktopApi?.savedApps.list()
      setAppleItems(items??[]);setPopup('apple')
    } catch {toast(t('failed'))}
  }
  const currentRule=state.rules.find(r=>r.id===detail?.src)
  const sourceRule=view.kind==='source'?state.rules.find(rule=>rule.id===view.id&&rule.enabled):undefined
  const sourceAccounts=sourceRule?accountState.accounts.filter(account=>account.channel===sourceRule.id):[]
  const activeAccountId=sourceRule?(accountState.active[sourceRule.id]??null):null
  const accountVersion=sourceRule?`${sourceRule.id}:${activeAccountId??''}:${sourceAccounts.find(account=>account.id===activeAccountId)?.updatedAt??''}`:`${view.kind}:${view.id??''}`
  const accountActive=!!sourceRule?.auth&&sourceAccounts.some(account=>account.id===activeAccountId&&account.status==='active')
  const accountControl=sourceRule?.auth?<AccountControl rule={sourceRule} accounts={sourceAccounts} activeId={activeAccountId} onSelect={selectAccount} onSave={saveAccount} onLogin={loginAccount} onRemove={removeAccount}/>:undefined
  const item=detail&&(state.items.find(x=>x.uid===detail.uid)??detail)
  const browserProps:DiscoveryBrowserProps={state,view,onView,query,mutate,onOpen,onAdd:()=>setPopup('add'),onRule,onRefresh:refresh}
  const close=()=>setDetail(null)
  const sidebar=<DiscoverySidebar {...{state,view,onView,onNewRule,mutate}} />
  const appleParams = view.kind === 'source' && view.id === 'apple' ? paramValues : undefined
  const content=<div className="discovery-root">
    {error?<div role="alert" className="discovery-loading">{error}<button className="db-btn" onClick={()=>void reload()}>{t('retry')}</button></div>
      : !state.rules.length?<div className="discovery-loading">{t('load')}</div>
      : view.kind==='rules'?<RuleManager state={state} mutate={mutate} onEdit={onRule} onNew={onNewRule}/>
      : <DiscoveryBrowser {...browserProps} paramValues={paramValues} selectParam={selectParam} accountControl={accountControl} accountVersion={accountVersion} accountActive={accountActive}/>}
    {item && (item.src==='apple'?<AppleDiscoveryDrawer key={item.uid} {...{item,state,mutate,query,onRule}} paramValues={appleParams} onClose={close}/>
      : <DiscoveryDrawer key={item.uid} rule={currentRule??{...newDiscoveryRule(),id:item.src,enabled:false,name:item.src}} {...{item,state,mutate,query,onRule}} onRefresh={refresh} onClose={close}/>)}
    {popup==='new'&&<Modal open title={t('new')} width={460} onClose={()=>setPopup(null)}>
      <div className="discovery-templates">
        <button className="discovery-blank" onClick={()=>{const blank=newDiscoveryRule();let n=1;while(state.rules.some(r=>r.id===blank.id))blank.id=`custom-${n++}`;onRule(blank)}}><IconPlus size={17}/><span className="discovery-template-label">{t('create')}</span><IconChevronRight size={16}/></button>
        <button onClick={()=>{onView({kind:'rules'});setImporting(true)}}><IconFileImport size={17}/><span className="discovery-template-label">{t('importRule')}</span><IconChevronRight size={16}/></button>
        <small>{t('builtin')}</small>
        {state.rules.filter(r=>['apple','github','play','red'].includes(r.id)).map(r=><button key={r.id} onClick={()=>onRule(r)}><DiscoveryIcon source={r.id} icon={r.icon}/><span className="discovery-template-label">{r.id==='red'&&locale==='en'?'Xiaohongshu':r.name}</span><IconChevronRight size={16}/></button>)}
      </div>
    </Modal>}
    {popup==='add'&&<AddDiscovery {...{state,query,mutate,onOpen}} accountState={accountState} saveAccount={saveAccount} loginAccount={loginAccount} removeAccount={removeAccount} selectAccount={selectAccount} sourceId={view.kind==='source'?view.id:undefined} onClose={()=>setPopup(null)} onApple={()=>void onApple()}/>}
    {popup==='apple'&&<ImportAppModal defaultCountry={countryParam?savedAppsRuleCountry(appleRule):'us'} countryParam={countryParam}
      rule={appleRule} query={query} params={appleParams}
      saved={appleItems} onClose={()=>setPopup(null)} onImported={reload} onViewSaved={()=>onView({kind:'library'})}/>}
    {editing&&<RuleEditor {...editing} items={state.items.filter(item=>item.src===editing.rule.id)} onClose={()=>setEditing(null)} onSave={onSave}/>}
  </div>
  return {sidebar,content,openApple}
}
