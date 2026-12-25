import type { DiscoveryCategory, DiscoveryChart, DiscoveryField, DiscoveryItem, DiscoveryParser, DiscoveryRequest, DiscoveryRule, DiscoveryTab, DiscoveryTabKind } from './discovery'
import { buildRequestPlan, matchLink, normalizeRule, parseResponse, readMapped } from './discovery-engine'
import { defaultDiscoveryPage } from './discovery-page'
import { APP_STORE_PINNED_COUNTRIES, APP_STORE_STOREFRONTS, storefrontOf } from './appstore-storefronts'
import { discoveryParamDefaults, paramVariables, resolveDiscoveryParams } from './discovery-params'
export { discoveryParamDefaults } from './discovery-params'

type Scope = 'base' | 'charts' | 'categories' | 'tabs'
const field = (key: string, path = key, required = false, type: DiscoveryField['type'] = 'string', fallback = ''): DiscoveryField => ({ key, path, required, type, fallback })
const parser = (root: string, ...fields: DiscoveryField[]): DiscoveryParser => ({ root, fields })
const get = (path: string, query: Record<string, unknown> = {}): DiscoveryRequest => ({ method: 'GET', path, query })
const repoPage = (path: string, query: Record<string, string> = {}): DiscoveryRequest => ({
  ...get(path, { ...query, page: '{page}', per_page: '{limit}' }),
  pagination: { kind: 'link', pageKey: 'page', sizeKey: 'per_page', size: 12 },
})
const tab = (label: string, kind: DiscoveryTabKind, request?: DiscoveryRequest, mapping?: DiscoveryParser): DiscoveryTab => ({
  label, kind, enabled: true, path: request?.path || '', field: '', request, parser: mapping,
})
const chart = (label: string, mode: DiscoveryChart['mode'], request: DiscoveryRequest, mapping?: DiscoveryParser, apiDomain?: string): DiscoveryChart => ({
  label, mode, enabled: true, limit: 100, path: request.path, request, parser: mapping, apiDomain,
})
const category = (label: string, value = label, key = 'category', param = value): DiscoveryCategory => ({ label, field: key, value, param, enabled: true })
const chartCategories = (charts: DiscoveryChart[], categories: DiscoveryCategory[]): DiscoveryCategory[] =>
  charts.flatMap(chart => categories.map(row => ({ ...row, chart: chart.label })))
const repositoryFields = () => [field('id', 'id', true), field('title', 'full_name', true), field('author', 'owner.login', true), field('metric', 'stargazers_count', true, 'number'), field('lang', 'language'), field('description'), field('url', 'html_url'), field('forks', 'forks_count', false, 'number')]
const notesFields = () => [field('id', 'note_id', true), field('title', 'note_title', true, 'string', '未命名笔记'), field('author', 'author_name'), field('metric', 'like_num', false, 'number'), field('url', 'note_link'), field('category', 'note_type')]
const repoSample = { id: 1296269, name: 'Hello-World', full_name: 'octocat/Hello-World', owner: { login: 'octocat' }, stargazers_count: 4093, forks_count: 8141, description: 'My first repository on GitHub!', language: null, html_url: 'https://github.com/octocat/Hello-World' }
const ghBase = '/repos/{owner}/{repo}'
const ghSearch = '/search/repositories'
const issueParser: DiscoveryParser = {
  ...parser('$', { ...field('id', 'number', true), label: '议题编号' }, field('title', 'title', true), field('category', 'labels[0].name', false, 'string', 'Issue'), { ...field('count', 'comments', false, 'number'), label: '评论数' }, field('date', 'created_at')),
  filter: { path: 'pull_request', op: 'missing', value: '' }, dedupeKey: 'id',
}
const releaseParser = parser('$', field('version', 'tag_name', true), field('date', 'published_at'), field('notes', 'body'))
const readmeParser = parser('$', { ...field('description', 'content', true), transform: 'base64' })
const noteRequest: DiscoveryRequest = { method: 'POST', path: '/api/open/pgy/note/post/data', auth: 'apiKey', credential: 'xhs-brand', headers: { 'Access-Token': '{credential}', 'Content-Type': 'application/json' }, body: { user_id: '{account}', page_num: '{page}', page_size: '{limit}' }, pagination: { kind: 'page', pageKey: 'page_num', sizeKey: 'page_size', size: 20, nextPath: 'data.total_page' } }

/** Fixtures are strictly for the rule editor. The discovery library is populated by saved objects only. */
export function discoveryPresets(): DiscoveryRule[] {
  const base = { version: '1.0.0', enabled: true, interval: 'manual', recipeVersion: 2 }
  const appleFeedParser = () => ({ ...parser('feed.results', field('id','id',true), field('title','name',true), field('author','artistName'), field('category','genres[0].name'), field('releaseDate','releaseDate'), field('url','url')), sample: { feed: { results: [{ id:'6448311069', name:'ChatGPT', artistName:'OpenAI', genres:[{ name:'Productivity' }], releaseDate:'2026-01-02', url:'https://apps.apple.com/us/app/chatgpt/id6448311069' }] } } })
  const appleLegacyParser = () => ({ ...parser('feed.entry', field('id','id.attributes.im:id',true), field('title','im:name.label',true), field('author','im:artist.label'), field('category','category.attributes.label'), field('releaseDate','im:releaseDate.label'), field('url','link[0].attributes.href')), sample: { feed: { entry: [{ 'im:name':{ label:'ChatGPT' }, 'im:artist':{ label:'OpenAI' }, id:{ attributes:{ 'im:id':'6448311069' } }, category:{ attributes:{ label:'Productivity' } }, 'im:releaseDate':{ label:'2026-01-02T00:00:00-07:00' }, link:[{ attributes:{ rel:'alternate', href:'https://apps.apple.com/us/app/chatgpt/id6448311069' } }] }] } } })
  const appleCharts = [chart('免费榜','free',get('/api/v2/{country}/apps/top-free/100/apps.json'),appleFeedParser(),'rss.marketingtools.apple.com'),chart('付费榜','paid',get('/api/v2/{country}/apps/top-paid/100/apps.json'),appleFeedParser(),'rss.marketingtools.apple.com'),chart('畅销榜','count',get('/{country}/rss/topgrossingapplications/limit=100/json'),appleLegacyParser(),'itunes.apple.com')]
  const appleCategories = [['效率','Productivity','6007'],['工具','Utilities','6002'],['娱乐','Entertainment','6016'],['摄影与录像','Photo & Video','6008'],['教育','Education','6017'],['游戏','Games','6014'],['图形与设计','Graphics & Design','6027']].map(([label,value,param])=>category(label,value,'category',param))
  const applePinned = new Set<string>(APP_STORE_PINNED_COUNTRIES)
  const appleCountryParam = {
    name:'country', label:'国家/地区', labelEn:'Country / region', type:'select' as const, default:'us', persist:true,
    options: [...APP_STORE_PINNED_COUNTRIES.map(code => storefrontOf(code)!), ...APP_STORE_STOREFRONTS.filter(item => !applePinned.has(item.code))]
      .map(item => ({ value:item.code, label:item.zh, labelEn:item.en.replace(/&#39;/g, "'").replace(/&amp;/g, '&'), ...(applePinned.has(item.code) ? { pinned:true } : {}) })),
  }
  const appleReviewsParser = () => ({ ...parser('data', field('id','id',true), field('author','attributes.userName'), field('title','attributes.title'), field('content','attributes.review',true), field('rating','attributes.rating',false,'number'), field('date','attributes.date')), sample: { data:[{ id:'rev-1', attributes:{ userName:'Alex', title:'Example review', review:'Great experience', rating:4, date:'2026-01-02T03:04:05Z' } }] } })
  const appleVersionsParser = () => ({ ...parser('data[0].attributes.platformAttributes.ios.versionHistory', { ...field('version','versionDisplay',true), fallbackPaths:['externalVersionId'] }, field('date','releaseDate'), field('notes','releaseNotes')), sample: { data:[{ attributes:{ platformAttributes:{ ios:{ versionHistory:[{ versionDisplay:'1.0', releaseDate:'2026-01-02', releaseNotes:'First release' }] } } } }] } })
  const appleCatalogHeaders = { Accept:'application/json', Origin:'https://apps.apple.com', Referer:'https://apps.apple.com/' }
  const appleReviewsRequest: DiscoveryRequest = { method:'GET', path:'/api/apps/v1/catalog/{country}/apps/{id}/reviews', query:{ platform:'web', limit:'20', offset:'{offset}', sort:'{sort}' }, headers:appleCatalogHeaders }
  const appleVersionsRequest: DiscoveryRequest = { method:'GET', path:'/api/apps/v1/catalog/{country}/apps/{id}', query:{ platform:'iphone', extend:'versionHistory' }, headers:appleCatalogHeaders }
  const apple: DiscoveryRule = {
    ...base, recipeVersion:3, id:'apple', name:'App Store', type:'app', domain:'apps.apple.com', apiDomain:'itunes.apple.com', path:'/{country}/app/id{id}',
    linkPatterns:['/{country}/app/{slug}/id{id}','/{country}/app/id{id}','/app/{slug}/id{id}','/app/id{id}'],
    request:get('/lookup',{id:'{id}', country:'{country}'}), searchRequest:get('/search',{term:'{keyword}',country:'{country}',media:'software',entity:'software',limit:'25'}),
    map:{title:'trackName',author:'artistName',metric:'averageUserRating'}, sample:{results:[{trackId:6448311069,trackName:'ChatGPT',artistName:'OpenAI',averageUserRating:4.82}]},
    parser:parser('results', field('title','trackName',true), field('author','artistName'), field('metric','averageUserRating',false,'number'), field('id','trackId',true)),
    params:[appleCountryParam],
    charts:appleCharts,
    categories:chartCategories(appleCharts, appleCategories),
    tabs:[tab('概览','overview'),tab('多国对比','compare'),tab('榜单','ranking'),{ ...tab('评价','reviews',appleReviewsRequest,appleReviewsParser()), apiDomain:'apps.apple.com' },{ ...tab('版本','versions',appleVersionsRequest,appleVersionsParser()), apiDomain:'apps.apple.com' },tab('收入','revenue')],
  }
  const githubCharts = [chart('热门仓库','metric',repoPage(ghSearch,{q:'stars:>10000',sort:'stars',order:'desc'}),{...parser('items',...repositoryFields()),dedupeKey:'id'}),chart('最近更新','recent',repoPage(ghSearch,{q:'stars:>100',sort:'updated',order:'desc'}),{...parser('items',...repositoryFields()),dedupeKey:'id'})]
  const githubAccountCharts = [
    { ...chart('我的 Star','recent',repoPage('/user/starred',{sort:'updated',direction:'desc'}),{...parser('$',...repositoryFields()),dedupeKey:'id',sample:[repoSample]}), requiresAccount: true },
    { ...chart('我的项目','recent',repoPage('/user/repos',{affiliation:'owner',visibility:'all',sort:'updated',direction:'desc'}),{...parser('$',...repositoryFields()),dedupeKey:'id',sample:[repoSample]}), requiresAccount: true },
  ]
  const githubCategories = ['TypeScript','JavaScript','Swift','Rust','Python','Go'].map(lang=>category(lang,lang,'lang'))
  const github: DiscoveryRule = {
    ...base, recipeVersion:3, id:'github', name:'GitHub', type:'repo', domain:'github.com', apiDomain:'api.github.com', path:'/{owner}/{repo}', linkPatterns:['/{owner}/{repo}'],
    request:get(ghBase), searchRequest:repoPage(ghSearch,{q:'{keyword}'}), map:{title:'full_name', author:'owner.login', metric:'stargazers_count'},sample:repoSample,parser:parser('$',...repositoryFields()),
    auth:{ type:'token', label:'GitHub 账号', labelEn:'GitHub account', loginUrl:'https://github.com/settings/tokens/new', capabilities:['profile','saved','following','owned','write'] },
    charts:[...githubCharts, ...githubAccountCharts],
    categories:chartCategories(githubCharts, githubCategories),
    tabs:[tab('概览','overview'),tab('README','readme',get(ghBase+'/readme'),readmeParser),tab('版本发布','release',repoPage(ghBase+'/releases'),releaseParser),tab('Issues','issues',repoPage(ghBase+'/issues',{state:'all'}),issueParser)],
  }
  const play: DiscoveryRule = {
    ...base,id:'play',name:'Google Play',type:'app',domain:'play.google.com',apiDomain:'play.google.com',path:'/store/apps/details?id={id}',linkPatterns:['/store/apps/details?id={id}'],
    request:get('/store/apps/details',{id:'{id}'}),map:{title:'title',author:'author',metric:'rating'},sample:{id:'com.duolingo',title:'Duolingo',author:'Duolingo, Inc.',rating:4.7},
    charts:[],categories:[],tabs:[tab('概览','overview'),tab('评价','reviews'),tab('版本','versions')],
  }
  const red: DiscoveryRule = {
    ...base,id:'red',name:'小红书',type:'note',domain:'www.xiaohongshu.com',apiDomain:'adapi.xiaohongshu.com',path:'/explore/{id}',linkPatterns:['/explore/{id}','/discovery/item/{id}'],
    request:noteRequest,map:{title:'note_title',author:'author_name',metric:'like_num'},parser:parser('data.datas[0]',...notesFields()),
    sample:{success:true,data:{page_num:1,total_page:1,datas:[{note_id:'67fca12045',note_title:'如何搭建自己的设计素材库',author_name:'示例作者',note_type:1,like_num:0,note_link:'https://www.xiaohongshu.com/explore/67fca12045'}]}},
    charts:[chart('授权笔记','source',noteRequest,{...parser('data.datas',...notesFields()),dedupeKey:'note_id'})],categories:[],tabs:[tab('正文','body'),tab('图片','gallery'),tab('评论','comments'),tab('作者','author')],
  }
  return structuredClone([apple, github, play, red].map(withPage))
}

function withPage(rule: DiscoveryRule): DiscoveryRule {
  return { ...rule, page: defaultDiscoveryPage(rule) }
}

export function newDiscoveryRule(): DiscoveryRule {
  return withPage({ id:'custom',name:'',type:'article',version:'1.0.0',recipeVersion:2,enabled:true,interval:'manual',domain:'example.org',apiDomain:'example.org',path:'/item/{id}',linkPatterns:['/item/{id}'],
    request:get('/item/{id}'),searchRequest:get('/search',{q:'{keyword}'}),sample:{data:{id:'demo',title:'示例内容',author:{name:'示例作者'},value:0}},map:{title:'data.title',author:'data.author.name',metric:'data.value'},
    charts:[],categories:[],tabs:[tab('概览','overview'),tab('来源数据','json')],
  })
}

// Editor helpers
export function defaultDiscoveryParser(section: Scope, rule: DiscoveryRule, index = 0): DiscoveryParser {
  const row = section === 'base' ? rule : rule[section][index]
  if (row?.parser) return structuredClone(row.parser)
  if (section === 'base') return parser('$', ...Object.entries(rule.map).map(([k,p])=>field(k,p,k==='title')))
  if (section === 'charts') {
    return rule.id === 'apple' ? parser('feed.results',field('id','id',true),field('title','name',true),field('author','artistName'),field('category','genres[0].name'),field('releaseDate','releaseDate'),field('url','url'))
      : parser('items',field('id','id',true),field('title','title',true),field('author'),field('metric'))
  }
  if (section === 'categories') return parser('items',field('match',rule.categories[index]?.field||'category'),field('title'),field('category'))
  const t=rule.tabs[index]
  switch(t?.kind){
    case 'text': return parser('$',field('value',t.field||'description',true))
    case 'fields': case 'json':return parser('$',field('value',t.field||'$',true,'json'))
    case 'release':return structuredClone(releaseParser)
    case 'readme':return parser('$',field('description',t.field||'description'))
    case 'issues':return structuredClone(issueParser)
    case 'versions':return parser('versions',field('version','version',true),field('date','releaseDate'),field('notes','releaseNotes'))
    case 'comments':case 'reviews':return parser(t.kind,field('id'),field('author'),field('stars','rating',false,'number'),field('title'),field('content','content',true),field('date'))
    case 'compare':return parser('regions',field('code'),field('rating'),field('count'),field('price'),field('version'))
    case 'ranking':return parser('rankings',field('title'),field('rank'))
    case 'gallery':return parser('screens',field('image','$',true))
    case 'video':return parser('$',field('video',t.field||'video',true))
    case 'author':return parser('$',field('author'),field('description'))
    case 'trend':case 'revenue':return parser('$',field('value',t.field||'metric'))
    default:return parser('$',field('title'),field('author'),field('description'),field('version'),field('category'))
  }
}

function sampleKey(rule:DiscoveryRule):string {
  const paths = rule.id==='github'?['full_name']:rule.id==='apple'?['results[0].trackId']:rule.id==='red'?['data.datas[0].note_id']:['data.id','id','item.id']
  for(const path of paths){const id=readMapped(rule.sample,path);if(typeof id==='string'||typeof id==='number')return String(id)}
  return ''
}
export function discoveryTestVars(rule:DiscoveryRule,item?:DiscoveryItem):Record<string,unknown>{
  const id=item?.id||sampleKey(rule)||'demo'
  const name=String(item?.raw?.full_name||id)
  const [owner,repo]=name.split('/')
  const defaults=paramVariables(discoveryParamDefaults(rule))
  return {id,owner,repo:repo||'demo',country:'us',category:'',keyword:'design',sort:'recent',limit:12,page:1,offset:0,cursor:'',account:'demo-brand',detail:item?.raw||rule.sample,slug:'app',...defaults,...(item?.country?{country:item.country}:{})}
}
export function exampleDiscoveryUrl(rule:DiscoveryRule):string {
  const vars=discoveryTestVars(rule)
  const template=rule.linkPatterns[0]||rule.path||'/{id}'
  const path=template.replace(/[{]([a-zA-Z0-9_]+)[}]/g,(_,k:string)=>encodeURIComponent(String(vars[k]??'demo')))
  return path.startsWith('/')?'https://'+rule.domain+path:path
}
export function visibleDiscoveryTab(t:DiscoveryTab,item:DiscoveryItem):boolean {
  if(!t.enabled)return false
  if(!t.when)return true
  try {
    const extra = Object.fromEntries((item.extra ?? []).map(field => [field.key, field.value]))
    const value=readMapped({...item.raw,...item,...extra},t.when)
    return Array.isArray(value)?value.length>0:value!==undefined&&value!==null&&value!==''&&value!==false
  } catch { return false }
}
export function discoverySample(rule:DiscoveryRule,section:Scope,index=0,item?:DiscoveryItem):unknown {
  if(section==='base')return rule.sample
  const block=rule[section][index]
  if(block?.parser?.sample!==undefined)return block.parser.sample
  const example={id:'sample-1',title:'示例内容',description:'仅用于验证字段',author:'示例作者',category:'Productivity',metric:0,version:'1.0',lang:'TypeScript'}
  const data=item?{...example,...item.raw,...item}:example
  if(section==='categories')return {items:[data]}
  if(section==='charts'){
    if(rule.id==='github')return {items:[repoSample]}
    if(rule.id==='red')return rule.sample
    if(rule.id==='apple')return {feed:{results:[{id:'6448311069',name:'ChatGPT',artistName:'OpenAI',genres:[{name:'Productivity'}],releaseDate:'2026-01-02',url:'https://apps.apple.com/us/app/chatgpt/id6448311069'}]}}
    return {items:[data]}
  }
  const review={id:'r1',rating:4,author:'Alex',title:'Example',content:'Great experience',date:'2026-01-02'}
  switch(rule.tabs[index]?.kind){
    case 'issues':return [{id:101,number:1,title:'Example issue',comments:0,labels:[{name:'bug'}],created_at:'2026-01-04'},{id:102,number:2,title:'Example PR',pull_request:{},comments:1}]
    case 'release':return [{tag_name:'v1.0',body:'First release',published_at:'2026-01-02'}]
    case 'readme':return {content:'IyBIZWxsbyBXb3JsZAo=',encoding:'base64',description:'Example'}
    case 'reviews':return {reviews:[review]}
    case 'comments':return {comments:[review]}
    case 'versions':return {versions:[{version:'1.0.0',releaseDate:'2026-01-02',releaseNotes:'First release'}]}
    case 'gallery':return {screens:['https://example.org/cover.jpg']}
    case 'video':return {video:'https://example.org/example.mp4'}
    case 'compare':return {regions:[{code:'us',rating:4.8,count:32,price:'Free',version:'1.0'}]}
    case 'ranking':return {rankings:[{title:'Top Free',rank:1}]}
    default:return data
  }
}

export function testDiscoveryRule(input:DiscoveryRule,url:string){
  const rule=normalizeRule(input)
  const vars=matchLink(rule,url.trim())
  if(!vars)throw new Error('链接域名或路径与站点规则不符')
  const parsed=parseResponse(defaultDiscoveryParser('base',rule),rule.sample)
  if(parsed.output.length!==1)throw new Error('基础信息应匹配一条记录')
  const fields=parsed.output[0]
  if(!String(fields.title??'').trim())throw new Error('标题未匹配')
  const key=sampleKey(rule)||String(fields.id??'')
  if(key&&(rule.id==='github'?key.toLowerCase()!==vars.id.toLowerCase():key!==vars.id))throw new Error('链接对象与示例响应不一致')
  const context={...discoveryTestVars(rule),...vars,...paramVariables(resolveDiscoveryParams(rule,undefined,undefined,vars))}
  const plan=buildRequestPlan(rule.apiDomain,rule.request,context)
  for(const section of ['charts','categories','tabs'] as const){
    rule[section].forEach((block,index)=>{
      if(!block.enabled||!block.parser)return
      try {parseResponse(block.parser,discoverySample(rule,section,index))}
      catch(err){throw new Error(`${block.label}: ${err instanceof Error?err.message:'解析失败'}`)}
    })
  }
  return {rule,fields,vars,url:plan.url}
}
