import queueModule from '../rust/target/wasm32-unknown-unknown/release/amc_relay_queue.wasm';

const policy = new WebAssembly.Instance(queueModule).exports;
export const queueSql = new TextDecoder().decode(
  new Uint8Array(policy.memory.buffer, policy.queue_sql_ptr(), policy.queue_sql_len()),
);
export const retryMs = policy.retry_ms;
