import { discoveryUid, type DiscoveryItem, type DiscoveryTab } from '../../shared/discovery'

const repoName = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/(?!\.{1,2}$)[a-z0-9._-]{1,100}$/i
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
const count = (n: unknown): n is number => n === 0 || positive(n)
const text = (v: unknown, max: number) => typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max) : ''

export function githubDetail(item: DiscoveryItem, allowPrivate = item.raw?.private === true) {
  const { id, title, raw } = item
  if (item.src !== 'github' || item.type !== 'repo' || !repoName.test(title) || !positive(Number(id)) ||
      id !== String(Number(id)) || item.uid !== discoveryUid('github', 'repo', id) ||
      item.url !== `https://github.com/${title}` || raw?.full_name !== title || raw.id !== Number(id)) {
    throw new Error('GitHub 仓库标识不一致，请重新获取')
  }
  // Only expose canonical, checked fields to template expansion, never renderer-supplied URLs or metadata.
  const verified = githubItem(raw, allowPrivate)
  const [owner, repo] = title.split('/')
  return { id: title, owner, repo, detail: verified.raw }
}

const pageParams = { page: /^(?:[1-9]\d{0,2}|1000)$/, per_page: /^(?:[1-9]\d?|100)$/ }
const searchParams = {
  ...pageParams, q: /^[^\x00-\x1f\x7f\ufffd]{1,256}$/,
  sort: /^(stars|forks|help-wanted-issues|updated)$/, order: /^(asc|desc)$/,
}
const issueParams = {
  ...pageParams, state: /^(open|closed|all)$/, sort: /^(created|updated|comments)$/, direction: /^(asc|desc)$/,
}
const starredParams = { ...pageParams, sort: /^(created|updated)$/, direction: /^(asc|desc)$/ }
const accountRepoParams = {
  ...pageParams, visibility: /^(all|public|private)$/, affiliation: /^(?:owner|collaborator|organization_member)(?:,(?:owner|collaborator|organization_member))*$/,
  type: /^(all|owner|member)$/, sort: /^(created|updated|pushed|full_name)$/, direction: /^(asc|desc)$/,
}

export function checkGithubRequest(url: URL, name: string | undefined, tab?: DiscoveryTab, account = false) {
  const denied = new Error('仅允许当前 GitHub 公开仓库或已登录账号的指定接口')
  if (url.origin !== 'https://api.github.com') throw denied
  let allowed: Record<string, RegExp>
  if (name === undefined) {
    if (account && !tab && url.pathname === '/user/starred') allowed = starredParams
    else if (account && !tab && url.pathname === '/user/repos') allowed = accountRepoParams
    else {
      if (tab || url.pathname !== '/search/repositories') throw denied
      if (!url.searchParams.get('q')?.trim()) throw new Error('请输入 GitHub 仓库搜索条件')
      allowed = searchParams
    }
  } else {
    const suffix = tab?.kind === 'release' ? '/releases' : tab?.kind === 'issues' ? '/issues' : tab?.kind === 'readme' ? '/readme' : ''
    if (!repoName.test(name) || (tab && !suffix) || url.pathname.toLowerCase() !== `/repos/${name}${suffix}`.toLowerCase()) throw denied
    allowed = tab?.kind === 'issues' ? issueParams : tab?.kind === 'release' ? pageParams : {}
  }
  const seen = new Set<string>()
  for (const [key, value] of url.searchParams) {
    if (seen.has(key) || !Object.hasOwn(allowed, key) || !allowed[key].test(value)) throw new Error('GitHub 查询参数不符合要求')
    seen.add(key)
  }
}

export function githubItem(raw: Record<string, unknown>, allowPrivate = false): DiscoveryItem {
  const title = raw.full_name, owner = raw.owner as { login?: string } | null
  if (typeof title !== 'string' || !repoName.test(title) || title.split('/')[0] !== owner?.login ||
      !positive(raw.id) || (!allowPrivate && (raw.private || (raw.visibility && raw.visibility !== 'public'))) ||
      !count(raw.stargazers_count) || !count(raw.forks_count)) throw new Error('GitHub 仓库数据格式不符')
  const id = String(raw.id), author = owner.login, url = `https://github.com/${title}`
  const description = text(raw.description, 512), lang = text(raw.language, 64)
  const updated = text(raw.updated_at, 32)
  return {
    uid: discoveryUid('github', 'repo', id), id, src: 'github', type: 'repo', title, author, url,
    description, lang, metric: String(raw.stargazers_count),
    raw: {
      id: raw.id, full_name: title, name: title.split('/')[1], owner: { login: author }, html_url: url, private: raw.private === true,
      description, language: lang, stargazers_count: raw.stargazers_count, forks_count: raw.forks_count,
      open_issues_count: count(raw.open_issues_count) ? raw.open_issues_count : null,
      default_branch: text(raw.default_branch, 255), updated_at: Number.isFinite(Date.parse(updated)) ? updated : '',
    },
  }
}

export function githubPayload(data: unknown, name: string | undefined, tab?: DiscoveryTab, account = false) {
  const invalid = new Error('GitHub 响应数据格式不符')
  if (!data || typeof data !== 'object') throw invalid
  const obj = data as Record<string, unknown>
  if (tab?.kind === 'readme') {
    if (obj.encoding !== 'base64' || typeof obj.content !== 'string') throw invalid
  } else if (tab) {
    if (!Array.isArray(data) || data.length > 100) throw invalid
    if (tab.kind === 'issues') {
      // PRs are returned by the issues endpoint even if the editable parser has no filter.
      if (data.some(row => !row || typeof row !== 'object')) throw invalid
      const issues = data.filter(row => !Object.hasOwn(row, 'pull_request'))
      if (issues.some(row => !positive(row.number) || typeof row.title !== 'string')) throw invalid
      return { data: issues, filtered: data.length - issues.length }
    }
    if (data.some(row => typeof row?.tag_name !== 'string')) throw invalid
  } else if (Array.isArray(data)) {
    if (!account || data.length > 100) throw invalid
    if (data.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw invalid
    for (const item of data) githubItem(item as Record<string, unknown>, account)
    return { data, filtered: 0 }
  } else if (name !== undefined) {
    if (githubItem(obj, account).title.toLowerCase() !== name.toLowerCase()) throw new Error('返回的仓库与输入不一致')
  } else {
    if (!Array.isArray(obj.items) || obj.items.length > 100) throw invalid
    for (const item of obj.items) {
      if (!item || typeof item !== 'object') throw invalid
      githubItem(item as Record<string, unknown>, account)
    }
  }
  return { data, filtered: 0 }
}
