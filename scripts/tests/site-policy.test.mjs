import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createMatcher, entryToRegExp, loadPolicy } from '../site/lib/request-policy.mjs'
import { getRisk, postReadOnly, cleanPath } from '../site/lib/classify.mjs'
import { buildPolicy, staleEntries } from '../site/lib/policy-build.mjs'
import { QA_ROOT } from '../site/lib/util.mjs'

const policy = {
  allow: {
    get: ['/api/auth/menu', '/api/sys/outcomemanage/patent/detail/{id}', '/api/static/assets/*'],
    post: ['/api/sys/outcomemanage/patent/page', '/api/approval/todo']
  },
  deny: { get: ['/api/businessOpportunity/deleteProgress/${businessOppId}', '/api/activity/cancelTopActivity/${id}'] }
}

const origin = 'http://192.168.100.153:8861'
const request = (method, pathname, resourceType = 'xhr', isNavigation = false, base = origin) => ({
  method,
  url: `${base}${pathname}`,
  resourceType,
  isNavigation
})

test('路径模板把各类参数占位都视为一段', () => {
  const matcher = entryToRegExp('/api/patent/detail/{id}')
  assert.equal(matcher.test('/api/patent/detail/123'), true)
  assert.equal(matcher.test('/api/patent/detail/123/extra'), false)
  const dollar = entryToRegExp('/api/businessOpportunity/deleteProgress/${businessOppId}')
  assert.equal(dollar.test('/api/businessOpportunity/deleteProgress/9'), true)
})

test('GET 危险接口即使带参数也被 deny 名单拦下', () => {
  const guard = createMatcher(policy, { origin })
  assert.equal(guard.match(request('GET', '/api/businessOpportunity/deleteProgress/9')).action, 'block')
  assert.equal(guard.match(request('GET', '/api/activity/cancelTopActivity/7')).action, 'block')
  assert.equal(guard.match(request('GET', '/api/businessOpportunity/deleteProgress/9')).reason, 'deny-list')
})

test('未知 GET 默认拦截，已知只读 GET/POST 正常放行', () => {
  const guard = createMatcher(policy, { origin })
  assert.equal(guard.match(request('GET', '/api/sys/unknown/query')).action, 'block')
  assert.equal(guard.match(request('GET', '/api/sys/unknown/query')).reason, 'unknown-get')
  assert.equal(guard.match(request('GET', '/api/auth/menu')).action, 'allow')
  assert.equal(guard.match(request('POST', '/api/sys/outcomemanage/patent/page')).action, 'allow')
  assert.equal(guard.match(request('POST', '/api/approval/todo')).action, 'allow')
  assert.equal(guard.match(request('POST', '/api/sys/unknown/add')).action, 'block')
  assert.equal(guard.match(request('POST', '/api/sys/unknown/add')).reason, 'unknown-post')
})

test('POST 文档导航默认拦截：即使路径在白名单也不放行', () => {
  const guard = createMatcher(policy, { origin })
  const result = guard.match(request('POST', '/api/sys/outcomemanage/patent/page', 'document', true))
  assert.equal(result.action, 'block')
  assert.equal(result.reason, 'post-navigation')
  // GET 顶层导航是页面本身，允许；iframe 的 document 不是顶层导航，必须拦
  assert.equal(guard.match(request('GET', '/patentManage', 'document', true)).action, 'allow')
  assert.equal(guard.match(request('GET', '/patentManage', 'document', false)).action, 'block')
  assert.equal(guard.match(request('GET', '/patentManage', 'document', false)).reason, 'document-not-navigation')
})

test('静态资源只放行 script/样式等，other 与任意 document 不享受放行', () => {
  const guard = createMatcher(policy, { origin })
  assert.equal(guard.match(request('GET', '/assets/index.js', 'script')).action, 'allow')
  assert.equal(guard.match(request('GET', '/assets/logo.png', 'image')).action, 'allow')
  assert.equal(guard.match(request('GET', '/beacon', 'other')).action, 'block')
  assert.equal(guard.match(request('GET', '/beacon', 'other')).reason, 'unknown-other')
  assert.equal(guard.match(request('GET', '/api/auth/menu', 'xhr', false, 'http://evil.example.com')).action, 'block')
  assert.equal(guard.match(request('HEAD', '/whatever')).action, 'allow')
})

test('跨域对象存储仅允许登记主机的 GET 静态资源', () => {
  const guardedPolicy = {
    ...policy,
    allow: { ...policy.allow, assetHosts: ['192.168.100.152:9000'] }
  }
  const guard = createMatcher(guardedPolicy, { origin })
  const imageUrl = 'http://192.168.100.152:9000/innovation-achievement-test/a.png'
  assert.equal(guard.match({ method: 'GET', url: imageUrl, resourceType: 'image' }).action, 'allow')
  assert.equal(guard.match({ method: 'GET', url: imageUrl, resourceType: 'image' }).reason, 'allowed-asset-host')
  assert.equal(guard.match({ method: 'GET', url: imageUrl, resourceType: 'xhr' }).action, 'block')
  assert.equal(guard.match({ method: 'POST', url: imageUrl, resourceType: 'image' }).action, 'block')
  assert.equal(guard.match({ method: 'GET', url: 'http://evil.example.com/a.png', resourceType: 'image' }).action, 'block')
})

test('运行期统计能区分允许的写请求、被拦截请求与未知请求', () => {
  const guard = createMatcher(policy, { origin })
  guard.match(request('POST', '/api/sys/outcomemanage/patent/page'))
  guard.match(request('POST', '/api/unknown/add'))
  guard.match(request('GET', '/api/unknown/query'))
  guard.match(request('GET', '/assets/index.js', 'script'))
  guard.match(request('GET', '/api/businessOpportunity/deleteProgress/9'))
  assert.equal(guard.stats.allowedWrites, 1)
  assert.equal(guard.stats.blockedWrites, 1)
  assert.equal(guard.stats.unknown, 2)
  assert.equal(guard.stats.byReason['unknown-post'], 1)
  assert.equal(guard.stats.byReason['unknown-get'], 1)
})

test('风险分级按 camelCase 词元判断，不被子串与尾词误导', () => {
  assert.equal(getRisk('/api/sys/presetData/${module}'), 'read')
  assert.equal(getRisk('/api/businessOpportunity/deleteProgress/${id}'), 'danger')
  assert.equal(getRisk('/api/activity/cancelTopActivity/${id}'), 'danger')
  assert.equal(getRisk('/api/sys/market/top'), 'suspect')
  // 未识别的 GET 不再默认 read
  assert.equal(getRisk('/api/sys/mystery/something'), 'suspect')
  assert.equal(postReadOnly('/api/sys/outcomemanage/patent/page'), true)
  assert.equal(postReadOnly('/api/sys/outcomemanage/patent/add'), false)
  assert.equal(cleanPath('/api/outcome/benefit/detail/${id} '), '/api/outcome/benefit/detail/${id}')
})

test('addViewCount 不得仅凭尾词 count 获得只读授权', () => {
  const url = '/api/sys/achievementpromotion/detail/addViewCount'
  assert.equal(getRisk(url, 'addViewCount'), 'suspect')
  assert.equal(postReadOnly(url, 'addViewCount'), false)
  const built = buildPolicy([{ name: 'addViewCount', url, method: 'post', file: 'api.ts' }])
  assert.equal(built.summary.allowPost, 0)
  assert.equal(built.policy.allow.post.includes(url), false)
})

test('策略全量重建：旧授权不会续期', () => {
  const apis = [
    { name: 'getMenu', url: '/api/auth/menu', method: 'get', file: 'a.ts' },
    { name: 'deleteThing', url: '/api/thing/delete/${id}', method: 'get', file: 'a.ts' },
    { name: 'mysteryThing', url: '/api/mystery/something', method: 'get', file: 'a.ts' },
    { name: 'pageList', url: '/api/thing/page', method: 'post', file: 'a.ts' }
  ]
  const previous = {
    allow: { get: ['/api/stale/query'], post: ['/api/stale/add'] },
    deny: { get: [] }
  }
  const { policy: next } = buildPolicy(apis)
  assert.equal(next.allow.get.includes('/api/stale/query'), false)
  assert.equal(next.allow.post.includes('/api/stale/add'), false)
  assert.equal(next.allow.get.includes('/api/auth/menu'), true)
  assert.equal(next.deny.get.some((item) => item.includes('delete')), true)
  assert.equal(next.allow.get.includes('/api/mystery/something'), false)
  assert.equal(next.allow.post.includes('/api/thing/page'), true)

  const stale = staleEntries(previous, next)
  assert.deepEqual(stale.get, ['/api/stale/query'])
  assert.deepEqual(stale.post, ['/api/stale/add'])
})

test('人工例外只从 override 合入，并标记为 manual', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-policy-'))
  try {
    fs.writeFileSync(path.join(dir, 'request-policy.json'), JSON.stringify({
      allow: { get: ['/api/auth/menu'], post: [] },
      deny: { get: [], post: [] }
    }))
    fs.writeFileSync(path.join(dir, 'request-policy.override.json'), JSON.stringify({
      allow: {
        get: ['/api/manual/read'],
        post: ['/api/manual/post'],
        assetHosts: ['files.example.com']
      },
      deny: { get: [], post: [] }
    }))
    const merged = loadPolicy(path.join(dir, 'request-policy.json'))
    assert.equal(merged.allow.get.includes('/api/manual/read'), true)
    assert.equal(merged.manual.get.includes('/api/manual/read'), true)
    assert.equal(merged.manual.post.includes('/api/manual/post'), true)
    assert.equal(merged.allow.assetHosts.includes('files.example.com'), true)
    assert.equal(merged.manual.assetHosts.includes('files.example.com'), true)
    const guard = createMatcher(merged, { origin })
    assert.equal(guard.match(request('GET', '/api/manual/read')).reason, 'manual-override')
    assert.equal(guard.match({
      method: 'GET',
      url: 'http://files.example.com/a.png',
      resourceType: 'image'
    }).reason, 'allowed-asset-host')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('生成策略可用，危险 GET 在 deny 名单，addViewCount 不在白名单', () => {
  const generated = loadPolicy(path.join(QA_ROOT, 'config/site/request-policy.json'))
  assert.ok(generated.allow.get.length > 50)
  assert.ok(generated.deny.get.some((item) => item.includes('deleteProgress')))
  assert.ok(generated.deny.get.some((item) => item.includes('cancelTopActivity')))
  assert.equal(generated.allow.post.some((item) => /addViewCount$/i.test(item)), false)
  assert.equal(generated.allow.get.some((item) => /addViewCount$/i.test(item)), false)
  const guard = createMatcher(generated, { origin })
  assert.equal(guard.match(request('POST', '/api/sys/outcomemanage/patent/page')).action, 'allow')
  assert.equal(guard.match(request('POST', '/api/sys/outcomemanage/patent/add')).action, 'block')
  assert.equal(guard.match(request('POST', '/api/sys/achievementpromotion/detail/addViewCount')).action, 'block')
})