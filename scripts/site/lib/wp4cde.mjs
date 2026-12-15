export const WP4_STATUS = ['PASS','FAIL','BLOCKED','NOT_APPLICABLE']
export function classifyForm(profile, obs={}) {
 const expected=['页面可打开','表单结构可识别','字段与必填标记可采集','动态参数正确','无业务写请求']
 if(obs.blocked) return {status:'BLOCKED',reasonCode:obs.reasonCode||'precondition-missing',reasons:obs.reasons||['缺少真实前置数据'],expected}
 if(obs.executionError) return {status:'FAIL',reasonCode:'execution-error',reasons:[obs.executionError],expected}
 if(!obs.pageReady) return {status:'FAIL',reasonCode:'page-not-ready',reasons:['页面没有可读内容'],expected}
 if(!obs.formPresent) return {status:'FAIL',reasonCode:'form-container-missing',reasons:['没有发现表单控件或自定义表单容器'],expected}
 if(profile.requiresParams&&!obs.paramsSatisfied) return {status:'BLOCKED',reasonCode:'required-route-params-missing',reasons:['缺少真实编辑/流程参数，不猜测 ID'],expected}
 if(!obs.fieldCount&&!profile.customForm) return {status:'BLOCKED',reasonCode:'fields-not-discoverable',reasons:['未发现可核验字段'],expected}
 if(obs.writeCount>0) return {status:'FAIL',reasonCode:'unexpected-write-request',reasons:['出现业务写请求'],expected}
 return {status:'PASS',reasonCode:'form-structure-readonly-verified',reasons:[],expected}
}
export function classifySpecial(profile,obs={}) {
 const expected=['页面可打开','关键接口成功','核心可视化/内容区域渲染','无业务写请求']
 if(obs.executionError) return {status:'FAIL',reasonCode:'execution-error',reasons:[obs.executionError],expected}
 if(!obs.pageReady) return {status:'FAIL',reasonCode:'page-not-ready',reasons:['页面没有可读内容'],expected}
 const failed=(obs.requiredQueries||[]).filter(x=>x.status==='FAIL')
 const missing=(obs.requiredQueries||[]).filter(x=>x.status==='MISSING')
 if(failed.length) return {status:'FAIL',reasonCode:'required-query-failed',reasons:failed.map(x=>x.name+' HTTP '+x.httpStatus+' code '+x.code),expected}
 if(missing.length) return {status:'BLOCKED',reasonCode:'required-query-not-observed',reasons:missing.map(x=>x.name+' 未观察到'),expected}
 if(profile.pageType==='dashboard'&&!obs.visualSurfaceCount) return {status:'FAIL',reasonCode:'dashboard-surface-missing',reasons:['看板没有图表/可视化容器'],expected}
 if(obs.writeCount>0) return {status:'FAIL',reasonCode:'unexpected-write-request',reasons:['出现业务写请求'],expected}
 if(profile.pageType==='business') return {status:'BLOCKED',reasonCode:'workflow-write-not-authorized',reasons:['流程状态变更需独立授权，本轮只做只读核验'],expected}
 return {status:'PASS',reasonCode:'special-page-readonly-verified',reasons:[],expected}
}
export function classifyRole(obs={}) {
 const expected=['真实身份和菜单接口成功','菜单权限与直接 URL 访问有记录','没有业务写请求']
 if(!obs.identityOk||!obs.menuOk) return {status:'BLOCKED',reasonCode:'role-identity-unavailable',reasons:['真实身份或菜单不可用'],expected}
 if(obs.writeCount>0) return {status:'FAIL',reasonCode:'unexpected-write-request',reasons:['权限检查出现业务写请求'],expected}
 if(obs.menuRoute===null) return {status:'BLOCKED',reasonCode:'menu-route-unmapped',reasons:['菜单与路由无法映射'],expected}
 if(obs.menuRoute===false&&obs.directAccessStatus===200&&obs.protectedApiCount>0) return {status:'FAIL',reasonCode:'possible-route-guard-gap',reasons:['菜单无权限但直达页面并调用受保护接口'],expected}
 return {status:'PASS',reasonCode:'role-access-observed',reasons:[],expected}
}
export function aggregateWp4(rows=[]) {
 const counts={PASS:0,FAIL:0,BLOCKED:0,NOT_APPLICABLE:0}
 for(const row of rows) if(counts[row.status]!==undefined) counts[row.status]++
 const status=counts.FAIL?'FAIL':counts.BLOCKED?'BLOCKED':counts.PASS?'PASS':'NOT_APPLICABLE'
 return {status,total:rows.length,counts,failed:rows.filter(x=>x.status==='FAIL').map(x=>x.routeId),blocked:rows.filter(x=>x.status==='BLOCKED').map(x=>x.routeId)}
}
export function safeLabel(label='') {
 return /(密码|口令|token|密钥|身份证|证件号|手机号|电话|邮箱|银行卡|账号|地址|薪酬)/i.test(String(label))?'[敏感字段]':String(label).replace(/[\s*:：]/g,'').trim()
}
