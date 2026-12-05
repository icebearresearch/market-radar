import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Database, siteRequest } from '../server/database';
import { Store } from '../server/store';
import { defaultRule } from '../shared/model';
if(!process.env.RADAR_DATA_URL)throw new Error('Cloud environment required');
const db=new Database(':memory:',''),store=new Store(':memory:');
const owner=randomUUID(),other=randomUUID();
try{
  const rule=await store.saveRule(owner,{...defaultRule,name:'Cloud persistence verification',enabled:false});
  assert.equal((await store.rules(owner))[0]?.id,rule.id);
  assert.equal((await store.rules(other)).length,0);
  await assert.rejects(store.saveRule(other,defaultRule,rule.id));
  const reopened=new Store(':memory:');
  assert.equal((await reopened.rules(owner))[0]?.name,rule.name);reopened.close();
  await assert.rejects(db.batch([{sql:'INSERT INTO triggers VALUES(?,?)',params:[owner,'{}']},{sql:'INSERT INTO missing_table VALUES(?)',params:[owner]}]));
  assert.equal(await db.one('SELECT id FROM triggers WHERE id=?',owner),undefined);
  const object='smoke-proof.json',body=JSON.stringify({id:owner});
  await siteRequest(`/objects/${object}`,{method:'PUT',body});
  assert.equal(await (await siteRequest(`/objects/${object}`)).text(),body);
  await store.deleteRule(owner,rule.id);
  console.log(JSON.stringify({storage:'Sites D1 + R2',checks:['owner isolation','persistent reopen','atomic rollback','object readback'],passed:true}));
}finally{await db.rows('DELETE FROM rules WHERE owner=?',owner);db.close();store.close();}
