/** Pure reference resolver; providers are supplied by the project adapter. */
export function resolveReferences(value, providers, where = '', chain = []) {
  if (typeof value === 'string' && /^\$[A-Z]+\./.test(value)) {
    const match = /^\$([A-Z]+)\.([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*)$/.exec(value)
    if (!match) throw new Error(`${where}: 非法数据引用 ${value}（引用必须占据完整字段）`)
    if (chain.includes(value)) throw new Error(`${where}: 数据引用循环 ${[...chain, value].join(' → ')}`)
    const [, namespace, key] = match
    if (!Object.hasOwn(providers, namespace)) throw new Error(`${where}: 未注册数据命名空间 ${namespace}`)
    let resolved = providers[namespace]
    for (const part of key.split('.')) {
      if (['__proto__', 'prototype', 'constructor'].includes(part) || resolved == null || !Object.hasOwn(resolved, part)) {
        throw new Error(`${where}: 不存在的数据引用 ${value}`)
      }
      resolved = resolved[part]
    }
    if (resolved === undefined || resolved === null || (namespace === 'ENV' && resolved === '')) {
      throw new Error(`${where}: 数据引用 ${value} 没有可用值`)
    }
    return resolveReferences(resolved, providers, where, [...chain, value])
  }
  if (Array.isArray(value)) return value.map((x, i) => resolveReferences(x, providers, `${where}[${i}]`, chain))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveReferences(v, providers, `${where}.${k}`, chain)]))
  }
  return value
}
