import type { DiscoveryParamValues, DiscoveryRule } from '../../../shared/discovery'
import { discoveryParamValue } from '../../../shared/discovery-params'

const storageKey = (rule: DiscoveryRule) => `fb.discovery.params.${rule.id}.${rule.domain}.${rule.apiDomain}`

// Store explicit choices only. A changed default must take effect until the user chooses a value.
export function rememberedParams(rule: DiscoveryRule): DiscoveryParamValues {
  const values: DiscoveryParamValues = {}
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(rule)) ?? '{}')
    for (const param of rule.params ?? []) {
      if (!param.persist || !Object.hasOwn(raw, param.name)) continue
      try { values[param.name] = discoveryParamValue(param, raw[param.name]) }
      catch { /* A removed option or changed type falls back independently. */ }
    }
  } catch { /* Preferences are optional. */ }
  return values
}

export function saveParamPreferences(rule: DiscoveryRule, name?: string, value?: string | string[]) {
  const values = rememberedParams(rule)
  const param = rule.params?.find(p => p.name === name)
  if (param?.persist) values[param.name] = discoveryParamValue(param, value)
  try {
    if (Object.keys(values).length) localStorage.setItem(storageKey(rule), JSON.stringify(values))
    else localStorage.removeItem(storageKey(rule))
  } catch { /* A blocked or full store must not prevent the query. */ }
}
