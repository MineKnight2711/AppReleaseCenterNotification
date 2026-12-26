// Isolated D1 metrics. No Wrangler credentials or remote binding.
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = path => readFileSync(new URL(path, import.meta.url));
const wasm = read('../rust/target/wasm32-unknown-unknown/release/amc_relay_queue.wasm');
const p = (await WebAssembly.instantiate(wasm)).instance.exports;
const sql = new TextDecoder().decode(new Uint8Array(p.memory.buffer, p.queue_sql_ptr(), p.queue_sql_len()));
const old = "SELECT doc FROM remote_commands WHERE status=? AND lane=? AND (target_desktop_id=? OR target_desktop_id='') ORDER BY created_at ASC LIMIT ?";
const mf = new Miniflare(convertV4MiniflareOptions({
  workers: [{
    modules: true,
    compatibilityDate: '2026-09-01',
    script: 'export default {fetch() {return new Response(null)}}',
    d1Databases: ['DB'],
  }],
  d1Persist: false,
}));
try {
  const db = await mf.getD1Database('DB');
  const schema = read('schema.sql').toString().replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');
  for (const stmt of schema.split(';').map(s => s.trim()).filter(Boolean)) {
    await db.prepare(stmt).run();
  }
  const put = db.prepare('INSERT INTO remote_commands VALUES (?, ?, ?, ?, ?, ?)');
  const readPair = async lane => {
    const values = ['queued',lane,'pc',10];
    const [before,after] = await db.batch([old,sql].map(q => db.prepare(q).bind(...values)));
    assert.deepEqual(after.results.map(r=>r.doc),before.results.map(r=>r.doc));
    return [before.meta.rows_read,after.meta.rows_read];
  };
  for (let batch=0; batch<3; batch++) {
    await db.batch(Array.from({length:100},(_,i)=>{
      const id=batch*100+i;
      return put.bind(String(id),'done',id%2?'control':'release','pc',new Date(1000*id).toISOString(),JSON.stringify({id}));
    }));
  }
  let totalOld=0, totalNew=0;
  for (const lane of ['control','release']) {
    const [before,after] = await readPair(lane);
    let checks=1;
    for(let left=12000; left>0; checks++) left-=p.retry_ms(checks,left,Number(lane==='control'));
    totalOld+=before*13;
    totalNew+=after*checks;
    console.log('empty', lane, {before, after, checks});
  }
  console.log('one pair of empty 12s polls', {totalOld,totalNew});
  assert(totalNew <= totalOld);
  for (let batch=0; batch<3; batch++) {
    await db.batch(Array.from({length:100},(_,i)=>{
      const id=batch*100+i;
      return put.bind('queued-'+id,'queued',id%2?'control':'release',['pc','other',''][id%3],new Date(1000*id).toISOString(),JSON.stringify({id}));
    }));
  }
  for (const lane of ['control','release']) {
    const [before,after]=await readPair(lane);
    console.log('100 matching records, limit 10',lane,{before,after});
    assert(after < before);
  }
} finally {
  await mf.dispose();
}
