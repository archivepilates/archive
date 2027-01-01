import assert from 'node:assert/strict';
import {chmod,lstat,mkdir,mkdtemp,readFile,readdir,realpath,rm,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {mergeHelpProductEvidence} from '../../services/archive-help-member-access/help-roster-product-evidence.mjs';
import {stageHelpProductReview} from '../lib/help-roster-product-review-state.mjs';

const first='2026-12-06T06:00:00.000Z',next='2026-12-06T07:00:00.000Z',later='2026-12-06T08:00:00.000Z';
const row={productId:'400001',reasons:['catalog_missing']};
const drift={productId:'400002',reasons:['source_variant_conflict','title_mismatch']};
const write=(stateRoot,observedAt,evidence,apply=true)=>stageHelpProductReview(stateRoot,{observedAt,evidence,apply});
async function fixture(t){
  const root=await mkdtemp(join(await realpath(tmpdir()),'help-product-review-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'help-roster-product-review');
  return {root,dir,file:join(dir,'products.json')};
}

test('catalog review durable keys and stable timestamps across repeat and absence',()=>{
  const initial=mergeHelpProductEvidence(undefined,first,[row]);
  assert.strictEqual(mergeHelpProductEvidence(initial,first,[row]),initial);
  const repeated=mergeHelpProductEvidence(initial,next,[row,drift]);
  assert.deepEqual(repeated.products,[
    {...row,firstSeenAt:first,lastSeenAt:next},{...drift,firstSeenAt:next,lastSeenAt:next}
  ]);
  assert.deepEqual(mergeHelpProductEvidence(repeated,later,[]),{...repeated,observedAt:later});
  assert.throws(()=>mergeHelpProductEvidence(initial,first,[drift]),/roster_product_review_unverified/);
  assert.throws(()=>mergeHelpProductEvidence(repeated,first,[row]),/roster_product_review_unverified/);
  for(const evidence of [[row,row],[{...row,memberId:'100'}],[{...row,reasons:['unexpected']}],
    Array.from({length:513},(_,i)=>({...row,productId:String(100000+i)}))])
    assert.throws(()=>mergeHelpProductEvidence(undefined,first,evidence),/roster_product_review_unverified/);
});

test('plan does not write and actual write uses one private, minimal, atomic registry',async t=>{
  const {root,dir,file}=await fixture(t);
  await write(root,first,[],true);
  await write(root,first,[row],false);
  assert.deepEqual(await readdir(root),[]);
  await write(root,first,[row]);
  const before=await lstat(file);
  assert.equal(before.mode&0o777,0o600);
  assert.equal((await lstat(dir)).mode&0o777,0o700);
  await write(root,first,[row]);
  assert.equal((await lstat(file)).ino,before.ino);
  await write(root,next,[row,drift],false);
  assert.equal((await lstat(file)).ino,before.ino);
  await write(root,next,[row,drift]);
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')),mergeHelpProductEvidence(
    mergeHelpProductEvidence(undefined,first,[row]),next,[row,drift]));
  assert.deepEqual(await readdir(dir),['products.json']);
});

test('corrupt or unsafe state never gets overwritten or silently cleared',async t=>{
  const {root,dir,file}=await fixture(t);
  await write(root,first,[row]);
  await writeFile(file,'not-json');
  await assert.rejects(write(root,next,[row]),/roster_product_review_unverified/);
  assert.equal(await readFile(file,'utf8'),'not-json');
  await chmod(file,0o644);
  await assert.rejects(write(root,next,[row],false),/roster_product_review_unverified/);
  await rm(file);
  const target=join(root,'target');
  await writeFile(target,'not-owned-by-registry');
  await symlink(target,file);
  await assert.rejects(write(root,next,[row]),/roster_product_review_unverified/);
  assert.equal(await readFile(target,'utf8'),'not-owned-by-registry');
  await rm(file);
  await rm(dir,{recursive:true});
  await mkdir(target+'-dir');
  await symlink(target+'-dir',dir);
  await assert.rejects(write(root,next,[row]),/roster_product_review_unverified/);
  assert.deepEqual(await readdir(target+'-dir'),[]);
});
