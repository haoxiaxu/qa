import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMatcher, entryToRegExp, loadPolicy } from '../site/lib/request-policy.mjs'
import { getRisk, postReadOnly, cleanPath } from '../site/lib/classify.mjs'
import { join } from 'node:path'
import { QA_ROOT } from '../site/lib/util.mjs'

const policy = {
  allow: {
    get: ['/api/auth/menu', '/api/sys/outcomemanage/patent/detail/{id}', '/api/static/assets/*'],
    post: ['/api/sys/outcomemanage/patent/page', '/api/sys/outcomemanage/paper/page']
  },
  deny: { get: ['/api/businessOpportunity/deleteProgress/${businessOppId}', '/api/activity/cancelTopActivity/${id}'] }
}

const origin = 'http://192.168.100.153:8861'
const request = (method, pathname, resourceType = 'xhr', base = origin) => ({ method, url: `${base}${pathname}`, resourceType })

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

test('只读 POST 放行、未知请求拦截、页面资源放行、跨域拦截', () => {
  const guard = createMatcher(policy, { origin })
  assert.equal(guard.match(request('POST', '/api/sys/outcomemanage/patent/page')).action, 'allow')
  assert.equal(guard.match(request('POST', '/api/sys/outcomemanage/patent/add')).action, 'block')
  assert.equal(guard.match(request('GET', '/api/sys/unknown/query')).action, 'block')
  assert.equal(guard.match(request('GET', '/assets/index.js', 'script')).action, 'allow')
  assert.equal(guard.match(request('GET', '/api/auth/menu', 'xhr', 'http://evil.example.com')).action, 'block')
  assert.equal(guard.match(request('HEAD', '/whatever')).action, 'allow')
  assert.equal(guard.stats.blockedReasons['unknown-post'], 1)
})

test('风险分级按 camelCase 词元判断，不被子串误导', () => {
  assert.equal(getRisk('/api/sys/presetData/${module}'), 'read')
  assert.equal(getRisk('/api/businessOpportunity/deleteProgress/${id}'), 'danger')
  assert.equal(getRisk('/api/activity/cancelTopActivity/${id}'), 'danger')
  assert.equal(getRisk('/api/sys/market/top'), 'suspect')
  assert.equal(postReadOnly('/api/sys/outcomemanage/patent/page'), true)
  assert.equal(postReadOnly('/api/sys/outcomemanage/patent/add'), false)
  assert.equal(cleanPath('/api/sys/market/evaluation/page?outcomeId=1'), '/api/sys/market/evaluation/page')
})

test('生成策略可用，且危险 GET 一定在 deny 名单内', () => {
  const generated = loadPolicy(join(QA_ROOT, 'config/site/request-policy.json'))
  assert.ok(generated.allow.get.length > 50)
  assert.ok(generated.deny.get.some((item) => item.includes('deleteProgress')))
  assert.ok(generated.deny.get.some((item) => item.includes('cancelTopActivity')))
  const guard = createMatcher(generated, { origin })
  assert.equal(guard.match(request('POST', '/api/sys/outcomemanage/patent/page')).action, 'allow')
  assert.equal(guard.match(request('POST', '/api/sys/outcomemanage/patent/add')).action, 'block')
})
