// Run after the Rust/Wasm build, with Node 22.13+.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import core from '../src/relay_core.js';

const read = path => readFileSync(new URL(path, import.meta.url));
const wasm = read('../rust/target/wasm32-unknown-unknown/release/amc_relay_queue.wasm');
const p = (await WebAssembly.instantiate(wasm)).instance.exports;
const sql = new TextDecoder().decode(new Uint8Array(p.memory.buffer, p.queue_sql_ptr(), p.queue_sql_len()));
const db = new DatabaseSync(':memory:');
db.exec(read('schema.sql').toString());
const put = db.prepare('INSERT INTO remote_commands VALUES (?, ?, ?, ?, ?, ?)');
for (const id of ['pc', '', 'other']) {
  put.run('tie-' + id, 'queued', 'control', id, '1969-12-31T23:59:59.000Z', JSON.stringify({id}));
}
for (let id = 0; id < 300; id++) {
  put.run(String(id), id % 7 ? 'queued' : 'done', id % 3 ? 'release' : 'control',
    ['pc', '', 'other', null][id % 4], new Date(id * 1000).toISOString(), JSON.stringify({id}));
}
const old = "SELECT doc FROM remote_commands WHERE status=? AND lane=? AND (target_desktop_id=? OR target_desktop_id='') ORDER BY created_at ASC LIMIT ?";
const query = (statement, lane, target, limit, explain = false) => {
  const prepared = db.prepare((explain ? 'EXPLAIN QUERY PLAN ' : '') + statement);
  const args = ['queued', lane, target, limit];
  return statement === old ? prepared.all(...args) : prepared.all(Object.fromEntries(args.map((v,i) => ['?'+(i+1), v])));
};
for (const lane of ['control','release']) {
  for (const target of ['pc','other','unknown']) {
    for (const limit of [0,1,10,1000]) {
      const docs = statement => query(statement, lane, target, limit).map(row => row.doc);
      assert.deepEqual(docs(sql), docs(old));
    }
  }
}
const plan = query(sql, 'control', 'pc', 10, true).map(row => row.detail);
assert.equal(plan.filter(line => line.includes('USING INDEX remote_commands_queue')).length, 2);
assert(!plan.some(line => line.includes('TEMP B-TREE')));
console.log(plan);

mock.timers.enable({apis: ['Date','setTimeout']});
async function simulate(lane, schedule, arrival = Infinity) {
  let count = 0;
  const start = Date.now();
  const store = { async listRemoteCommands() {
    count++;
    return Date.now() - start >= arrival ? [{id: 1}] : [];
  }};
  let finished;
  const pending = core.waitForQueuedCommands(store, 'pc', 12000, lane, schedule)
    .then(rows => { finished = Date.now() - start; return rows; });
  for (let i = 0; i <= 121; i++) {
    await new Promise(resolve => setImmediate(resolve));
    if (finished !== undefined) break;
    mock.timers.tick(100);
  }
  assert(finished <= 12000);
  assert.equal((await pending).length, arrival <= 12000 ? 1 : 0);
  return { count, finished };
}
try {
  for (const lane of ['control','release']) {
    const before = await simulate(lane);
    const after = await simulate(lane, p.retry_ms);
    assert.equal(before.count, 13);
    assert.equal(after.count, lane === 'control' ? 10 : 6);
    let worst = 0;
    for (let at = 0; at <= 12000; at += 100) {
      worst = Math.max(worst, (await simulate(lane, p.retry_ms, at)).finished - at);
    }
    assert(worst < (lane === 'control' ? 1500 : 3000));
    console.log(lane, {before, after, worst});
  }
} finally {
  mock.timers.reset();
  db.close();
}
