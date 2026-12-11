import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeCaseModel, projectCaseModel } from '../../src/domain/case-model.mjs'
import { resolveReferences } from '../../src/domain/references.mjs'
import { validateDraft, FINGERPRINT_RE } from '../ai/lib.mjs'
import { validateAssertion, assertionRequiresWrite } from '../../config/assert-contract.mjs'
import { planHash } from '../lib/flow-state.mjs'
import { scopeRequirements, requirementVersion } from '../lib/catalog.mjs'

export const draft = () => ({
  schemaVersion: 2, module: '成果集市', title: '取消意向确认后停留详情', reqs: ['REQ-331-01'],
  tier: 'ui', prio: 'P1', dimension: 'positive', fingerprint: 'REQ-331-01|positive|cancelIntent',
  preconditions: ['已登录'], inputs: [],
  steps: [{ id:'S1', text:'打开意向确认', action:'open.applyDialog' }, { id:'S2', text:'取消', action:'click.cancel' }],
  expected: [{id:'E1',text:'弹窗关闭',check:{ref:'dialog.root',pred:'hidden'}},
    {id:'E2',text:'停留详情',check:{ref:'@page',pred:'urlContains',value:'/achievementfair/detail/'}}],
  assert: { type:'ui.expect' }
})
const context = { index:{requirements:[{id:'REQ-331-01'}]}, cases:[] }

test('结构化步骤/预期同时驱动文本投影与实际执行', () => {
  const model=normalizeCaseModel(draft()), row=projectCaseModel(model)
  assert.equal(model.assert.setup[1].action,'click.cancel')
  assert.deepEqual(model.assert.checks[0],model.expected[0].check)
  assert.match(row.测试步骤,/2\. 取消/)
  assert.deepEqual(JSON.parse(row.模型定义),model)
  assert.deepEqual(validateDraft(draft(),context).errors,[])
})
test('预期与另写的执行断言冲突被拒绝', () => {
  const d=draft();d.assert.checks=[{ref:'dialog.root',pred:'visible'}]
  assert.throws(()=>normalizeCaseModel(d),/不一致/)
})
test('每条步骤、预期都必须可执行，不能以文本冒充', () => {
  const d=draft();delete d.steps[0].action
  assert.throws(()=>normalizeCaseModel(d),/action/)
  const e=draft();delete e.expected[0].check
  assert.throws(()=>normalizeCaseModel(e),/check/)
})
test('具名解释器预期必须绑定对应解释器', () => {
  const d=draft();d.assert={type:'ui.composer'};d.steps=[{id:'S1',text:'进入输入区'}];d.expected=[{id:'E1',text:'控件齐全',verifies:'ui.composer'}]
  assert.equal(normalizeCaseModel(d).expected[0].verifies,'ui.composer')
  d.expected[0].verifies='ui.copy';assert.throws(()=>normalizeCaseModel(d),/verifies/)
})
for (const [name,mutate] of [
  ['未知动作', d=>d.steps[0].action='missing.action'],
  ['未知元素', d=>d.expected[0].check.ref='missing.element'],
  ['未知谓词', d=>d.expected[0].check.pred='missing'],
  ['缺少谓词取值', d=>delete d.expected[1].check.value],
  ['错误计数类型', d=>d.expected[0].check={ref:'dialog.buttons',pred:'count',value:'2'}],
  ['未声明字段', d=>d.expected[0].check.unused=true],
  ['重复检查', d=>d.expected[1].check={...d.expected[0].check}],
  ['不存在的语料', d=>d.expected[1].check.value='$CORPUS.missing'],
  ['不允许的环境变量', d=>d.expected[1].check.value='$ENV.TOKEN']
]) test(`${name}在草稿阶段失败`,()=>{const d=draft();mutate(d);assert.ok(validateDraft(d,context).errors.length)})
test('合法命名空间保持数值/对象类型并解析嵌套引用',()=>{
  const providers={CORPUS:{query:'hello'},PARAM:{range:{from:'start'},n:2},SAMPLE:{main:{id:'a'}},ENV:{BASE_URL:'https://example.test'},DATA:{n:'$PARAM.n'}}
  assert.deepEqual(resolveReferences({a:'$DATA.n',b:'$PARAM.range',c:'$SAMPLE.main.id',d:'$CORPUS.query',e:'$ENV.BASE_URL'},providers),{a:2,b:{from:'start'},c:'a',d:'hello',e:'https://example.test'})
})
test('缺失/循环/原型引用均拒绝',()=>{
  for(const x of ['$PARAM.missing','$MISSING.key','$PARAM.constructor'])assert.throws(()=>resolveReferences(x,{PARAM:{}}))
  assert.throws(()=>resolveReferences('$PARAM.a',{PARAM:{a:'$PARAM.b',b:'$PARAM.a'}}),/循环/)
  assert.throws(()=>resolveReferences('$ENV.BASE_URL',{ENV:{BASE_URL:''}}),/没有可用值/)
})
test('长章节、事件、公共属性指纹有效',()=>{
  for(const fp of ['REQ-3110-01|positive|sample','EVT-01|tracking|sample','PUB-01|tracking|sample'])assert.ok(FINGERPRINT_RE.test(fp))
})
test('表内已存在的指纹不能更名后再次合并',()=>{
  const d=draft();assert.ok(validateDraft(d,{...context,cases:[{id:'MARKET-001',title:'另一个标题',reqs:d.reqs,fingerprint:d.fingerprint}]}).errors.some(e=>e.includes('指纹已存在')))
})
test('具名断言嵌套类型错误和空字段集合被拒绝',()=>{
  assert.ok(validateAssertion({type:'api.searchRankRule',keyword:'x',rules:{0:[]}}).length)
  assert.ok(validateAssertion({type:'ui.cardFields',prompt:'x',fields:[]}).length)
})
test('写动作自动归类且不能靠省略 requiresWrite 绕过',()=>{
  assert.ok(assertionRequiresWrite({type:'ui.expect',setup:[{action:'click.confirm'}]}))
  assert.ok(assertionRequiresWrite({type:'ui.intentRoute'}))
  assert.equal(assertionRequiresWrite({type:'ui.expect',setup:[{action:'click.cancel'}]}),false)
})
test('覆盖检查的分母按版本收口，历史版本不算缺口，版本不明的条目仍要检查',()=>{
  const index={requirements:[
    {id:'REQ-180-311-01',version:'1.8.0'},
    {id:'REQ-181-0178-01',version:'1.8.1'},
    {id:'REQ-181-0178-02'},
    {id:'BAD-01'}
  ]}
  assert.deepEqual(scopeRequirements(index,'1.8.1').map(r=>r.id),['REQ-181-0178-01','REQ-181-0178-02','BAD-01'])
  assert.deepEqual(scopeRequirements(index,'1.8.0').map(r=>r.id),['REQ-180-311-01','BAD-01'])
  assert.equal(scopeRequirements(index).length,4,'不传版本时保持全量，兼容旧调用')
  assert.equal(requirementVersion({id:'REQ-181-0178-02'}),'1.8.1','缺 version 字段时从编号取')
  assert.equal(requirementVersion({id:'REQ-1734-01'}),null,'取不到版本归为不明，不能被静默排除')
})
test('批次审批哈希绑定用例表来源和定义',()=>{
  const a={version:'1.8.1',caseTable:{source:'a',snapshot:'s',definitionHash:'1'}}
  assert.notEqual(planHash(a),planHash({...a,caseTable:{...a.caseTable,definitionHash:'2'}}))
})

const agentDraft = (verification) => ({
  schemaVersion: 3, executionMode: 'agent', sideEffects: 'read', identity: 'admin', module: '成果集市',
  title: '收藏状态刷新后保留', reqs: ['REQ-331-01'], tier: 'ui', prio: 'P1', dimension: 'consistency',
  fingerprint: 'REQ-331-01|consistency|favoritePersist', preconditions: ['已登录'], inputs: [],
  steps: [{ id: 'S1', text: '收藏后刷新页面' }], expected: [{ id: 'E1', text: '仍显示已收藏', verification }]
})

test('Agent 验证契约只允许通用谓词，非法契约在生成阶段拒绝', () => {
  const ok = agentDraft({ kind: 'textEquals', targetHint: '收藏状态', value: '已收藏', requiresReload: true })
  assert.equal(normalizeCaseModel(ok).expected[0].verification.kind, 'textEquals')
  assert.match(projectCaseModel(normalizeCaseModel(ok)).验证方式, /textEquals：已收藏；定位提示：收藏状态；刷新后验证/)
  // visible/hidden 不接受值；count/checked 有明确类型；attributeEquals 必须给出属性。
  for (const [verification, pattern] of [
    [{ kind: 'visible', value: 'x' }, /不接受 value/],
    [{ kind: 'textEquals' }, /缺少明确的验证值/],
    [{ kind: 'missing' }, /验证类型不合法/],
    [{ kind: 'count', value: '2' }, /非负整数/],
    [{ kind: 'checked', value: 'true' }, /布尔值/],
    [{ kind: 'attributeEquals', value: 'x' }, /attribute/],
    [{ kind: 'textEquals', value: 'x', requiresReload: 'yes' }, /布尔值/],
    [{ kind: 'textEquals', value: 'x', unknown: 1 }, /未知字段/]
  ]) assert.throws(() => normalizeCaseModel(agentDraft(verification)), pattern)
  // 校验必须要求完整契约：新生成器漏写 verification 直接失败。
  assert.throws(() => normalizeCaseModel(agentDraft(undefined)), /缺少 verification/)
  // 脚本用例仍用 check/verifies，不接受 agent 的验证契约。
  const script = draft(); script.expected[0].verification = { kind: 'visible' }
  assert.throws(() => normalizeCaseModel(script), /不接受 verification/)
})
