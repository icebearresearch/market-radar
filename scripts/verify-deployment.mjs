import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const origin=process.argv[2]??'https://market-radar-lake.vercel.app';
let cookie='';
async function request(path,method='GET',body){
 const response=await fetch(new URL(`/api/${path}`,origin),{method,headers:{'Content-Type':'application/json','X-Radar-Client':'browser',Origin:origin,...(cookie?{Cookie:cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const values=response.headers.getSetCookie().map(value=>value.split(';')[0]);
 if(values.length)cookie=[...new Map([...cookie.split('; ').filter(Boolean),...values].map(v=>[v.split('=')[0],v])).values()].join('; ');
 if(!response.ok)throw new Error(`${path}: HTTP ${response.status}`);
 return response.status===204?null:response.json();
}
const snapshot=await request('snapshot?priceMinutes=5&volumeMinutes=5');
const initialRules=snapshot.rules.map(r=>r.id);let created,otherCookie='',otherRules=[];
try{
 assert(snapshot.markets.length>0);assert(snapshot.markets.some(m=>m.metrics.fresh));
 const input={...snapshot.rules[0],name:'Isolated deployment check',enabled:false,symbol:'BTCUSDT'};
 delete input.id;delete input.version;delete input.createdAt;
 created=await request('rules','POST',input);
 assert.equal((await request('snapshot')).rules.find(r=>r.id===created.id)?.enabled,false);
 const otherResponse=await fetch(new URL('/api/snapshot',origin));otherCookie=otherResponse.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');const other=await otherResponse.json();otherRules=other.rules.map(r=>r.id);
 assert(!other.rules.some(r=>r.id===created.id));
 const forbidden=await fetch(new URL('/api/rules',origin),{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(input)});
 assert.equal(forbidden.status,403);
 const records=await request('public/receipts');assert(records.length>0);
 const record=records[0],raw=await (await fetch(new URL(`/api/public/evidence/${record.evidenceHash}`,origin))).text();
 assert.equal(createHash('sha256').update(raw).digest('hex'),record.evidenceHash);
 const chain=await request(`public/receipts/${record.receiptId}`);assert.equal(chain.text.split('|')[16],`sha256:${record.evidenceHash}`);
 const reporter=await request('reporting/status');assert.equal(reporter.available,true);
 console.log(JSON.stringify({passed:true,markets:snapshot.markets.length,fresh:snapshot.markets.filter(m=>m.metrics.fresh).length,checks:['rule persistence','workspace isolation','CSRF rejection','public evidence hash','live Onyx receipt','cloud reporter readiness']}));
}finally{
 for(const id of otherRules)await fetch(new URL(`/api/rules/${id}`,origin),{method:'DELETE',headers:{'X-Radar-Client':'browser',Cookie:otherCookie,Origin:origin}});
 for(const id of [...initialRules,...(created?[created.id]:[])])await request(`rules/${id}`,'DELETE');
}
