import { DatabaseSync } from 'node:sqlite';
import { Database } from '../server/database';
import { z } from 'zod';
import { publicationSchema, evidenceSchema } from '../shared/reporting';
import { evidenceDigest } from '../server/report-evidence';
if(!process.env.RADAR_DATA_URL)throw new Error('Cloud environment required');
const local=new DatabaseSync('data/radar.sqlite',{readOnly:true}),remote=new Database(':memory:','');
let imported=0;
for(const row of local.prepare("SELECT owner,data FROM report_jobs WHERE json_extract(data,'$.status')='confirmed'").all()){
  const raw=z.string().parse(row.data),job=publicationSchema.parse(JSON.parse(raw));
  if(job.receiptId===0)continue;
  const record=local.prepare('SELECT data FROM report_evidence WHERE hash=?').get(job.evidenceHash);
  const evidence=evidenceSchema.parse(JSON.parse(z.string().parse(record?.data)));
  if(evidenceDigest(evidence)!==job.evidenceHash)throw new Error('Evidence hash mismatch');
  await remote.batch([{sql:'INSERT OR IGNORE INTO report_evidence VALUES(?,?,?)',params:[job.evidenceHash,z.string().parse(row.owner),JSON.stringify(evidence)]},{sql:'INSERT OR IGNORE INTO report_jobs VALUES(?,?,?,?)',params:[job.id,z.string().parse(row.owner),job.createdAt,raw]}]);imported++;
}
local.close();remote.close();console.log(JSON.stringify({confirmedReceiptsCopied:imported,activeBindingsCopied:0}));
