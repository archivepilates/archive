import test from 'node:test';
import assert from 'node:assert/strict';
import { staffImweb } from '../lib/imweb-staff-video-sync.mjs';

const success = '{"statusCode":200,"data":{}}';
function fixture(...outcomes) {
  const waits=[], calls=[];
  const options = {pause:ms=>waits.push(ms), execute:(binary,args,config)=>{
    calls.push({args,config});
    assert.ok(outcomes.length, 'Unexpected retry');
    const value = outcomes.shift();
    if (value instanceof Error) throw value;
    return value;
  }};
  return {waits,calls,options};
}
const cliFailure = (status, extra={}) => Object.assign(Error('CLI exit'), {
  stderr: JSON.stringify({error:{status_code:status,message:'private provider payload'}}), ...extra,
});
const readPaths = [
  [['member','list'],'member_list'], [['member','get','synthetic'],'member_get'],
  [['member','groups','list'],'member_group_list'], [['member','grades','list'],'member_grade_list'],
  [['member','groups','members','synthetic'],'member_group_members'],
  [['site','menu'],'site_menu'], [['order','list'],'order_list'],
];

test('every known native GET retries one structured server failure, and group membership remains paced',()=>{
  for(const [args] of readPaths) {
    const f=fixture(cliFailure(503),success);
    assert.equal(staffImweb(args,f.options).statusCode,200);
    assert.equal(f.calls.length,2);
    assert.deepEqual(f.calls[0],f.calls[1]);
    assert.ok(!f.calls[0].args.includes('--retry'));
    assert.deepEqual(f.waits,args[2]==='members'?[1500,2000]:[2000]);
  }
});
test('status-only zero-exit rate limit is preserved, and a second failure is reported without member data',()=>{
  for(const [args,operation] of readPaths) {
    const f=fixture('{"statusCode":429}',cliFailure(429));
    assert.throws(()=>staffImweb(args,f.options),error=>{
      assert.equal(error.code,'IMWEB_TRANSIENT_READ_FAILED');
      assert.deepEqual(error.failureDetails,{operation,readAttempts:2,statusCode:429});
      assert.ok(!String(error).includes('private provider payload'));
      return true;
    });
    assert.equal(f.calls.length,2);
    assert.equal(f.waits.at(-1),60_000);
  }
});
test('recognized native read timeouts retry; auth, invalid JSON and conflicting statuses fail closed',()=>{
  const args=['member','get','synthetic'];
  const net=fixture(Object.assign(Error(),{code:'ETIMEDOUT'}),success);
  staffImweb(args,net.options);
  assert.deepEqual(net.waits,[2000]);
  for(const [value,detail] of [
    [cliFailure(401),{statusCode:401}], [cliFailure(403),{statusCode:403}],
    ['not JSON',{failureKind:'invalid_json'}],
    [cliFailure(503,{stdout:'{"statusCode":429}'}),{failureKind:'conflicting_status'}],
    [Error('unstructured timeout'),{}],
  ]) {
    const f=fixture(value);
    assert.throws(()=>staffImweb(args,f.options),error=>{
      assert.equal(error.code,'IMWEB_REQUEST_FAILED');
      assert.equal(error.failureDetails.readAttempts,1);
      for(const [k,v] of Object.entries(detail)) assert.equal(error.failureDetails[k],v);
      return true;
    });
    assert.deepEqual(f.waits,[]);
    assert.equal(f.calls.length,1);
  }
});
test('refresh, unknown commands, dry-run preparation and actual writes never retry',()=>{
  for(const [args, operation] of [
    [['auth','refresh'],'auth_refresh'],
    [['other','get','synthetic'],'other_request'],
    [['member','update','groups','synthetic','--dry-run'],'member_group_prepare'],
    [['member','update','groups','synthetic','--yes'],'member_group_update'],
  ]) {
    const f=fixture(cliFailure(503));
    assert.throws(()=>staffImweb(args,f.options),{code:'IMWEB_REQUEST_FAILED',failureDetails:{operation,statusCode:503}});
    assert.equal(f.calls.length,1);
    assert.deepEqual(f.waits,[]);
  }
});
test('zero-exit quota envelope retains non-dispatch classification and contradictions stay unknown',()=>{
  const args=['member','update','groups','synthetic','--yes'];
  assert.throws(()=>staffImweb(args,{execute:()=>JSON.stringify({error:{code:'write_quota_exceeded'}})}),{code:'IMWEB_LOCAL_WRITE_QUOTA_EXCEEDED'});
  assert.throws(()=>staffImweb(args,{execute:()=>JSON.stringify({error:{code:'write_quota_exceeded'},statusCode:429})}),{code:'IMWEB_REQUEST_FAILED'});
});
