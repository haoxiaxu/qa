import test from 'node:test'
import assert from 'node:assert/strict'
import {classifyForm,classifySpecial,classifyRole,aggregateWp4,safeLabel} from '../site/lib/wp4cde.mjs'
test('form PASS requires visible structure and no writes',()=>assert.equal(classifyForm({}, {pageReady:true,formPresent:true,fieldCount:4,writeCount:0}).status,'PASS'))
test('edit form without real id is BLOCKED',()=>assert.equal(classifyForm({requiresParams:true},{pageReady:true,formPresent:true,fieldCount:4,paramsSatisfied:false}).reasonCode,'required-route-params-missing'))
test('missing form structure FAIL',()=>assert.equal(classifyForm({}, {pageReady:true,formPresent:false}).status,'FAIL'))
test('dashboard required API missing BLOCKED',()=>assert.equal(classifySpecial({pageType:'dashboard'},{pageReady:true,visualSurfaceCount:2,requiredQueries:[{status:'MISSING',name:'core'}]}).status,'BLOCKED'))
test('dashboard no visualization FAIL',()=>assert.equal(classifySpecial({pageType:'dashboard'},{pageReady:true,visualSurfaceCount:0,requiredQueries:[]}).status,'FAIL'))
test('role without identity BLOCKED',()=>assert.equal(classifyRole({identityOk:false}).status,'BLOCKED'))
test('menu hidden but direct route may indicate guard gap',()=>assert.equal(classifyRole({identityOk:true,menuOk:true,menuRoute:false,directAccessStatus:200,protectedApiCount:1}).status,'FAIL'))
test('sensitive field labels are redacted',()=>assert.equal(safeLabel('手机号'),'[敏感字段]'))
test('aggregate retains BLOCKED',()=>assert.equal(aggregateWp4([{routeId:'a',status:'PASS'},{routeId:'b',status:'BLOCKED'}]).status,'BLOCKED'))
