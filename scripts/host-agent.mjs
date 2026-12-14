/**
 * 主机实时遥测代理（真实数据，非仿真）。
 *
 * 说明：它读取的是这台电脑的 CPU/内存真实数据，run_location=host（近端），
 * data_origin=live。它不能替代 ESP32-S3 板端采集，报告里必须分开表述。
 */
import os from 'node:os';

const BASE = (process.env.EGOLINK_URL || 'http://localhost:8787').replace(/\/$/, '');
const DEVICE = process.env.EGOLINK_DEVICE || 'egolink-dev-01';
const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > -1 ? process.argv[i + 1] : d;
};
const DURATION = Number(arg('duration', 0)) * 1000;
const INTERVAL = Number(arg('interval', 3000));

function cpuSnapshot() {
  return os.cpus().reduce(
    (a, c) => {
      const t = c.times;
      a.idle += t.idle;
      a.total += t.user + t.nice + t.sys + t.idle + t.irq;
      return a;
    },
    { idle: 0, total: 0 }
  );
}

let prev = cpuSnapshot();
let seq = 0;

async function post() {
  const cur = cpuSnapshot();
  const dTotal = Math.max(1, cur.total - prev.total);
  const dIdle = cur.idle - prev.idle;
  const cpu = Math.max(0, Math.min(100, (1 - dIdle / dTotal) * 100));
  prev = cur;
  seq += 1;

  const memTotal = os.totalmem();
  const memUsed = memTotal - os.freemem();
  const obs = {
    record_id: `obs_host_${Date.now()}_${seq}`,
    device_id: DEVICE,
    source: 'host',
    status: 'ok',
    captured_at: new Date().toISOString(),
    time_quality: 'synced',
    unit: '%',
    value_num: Math.round(cpu * 10) / 10,
    value_json: {
      cpu_pct: Math.round(cpu * 10) / 10,
      mem_pct: Math.round((memUsed / memTotal) * 1000) / 10,
      mem_used_gb: Math.round((memUsed / 1024 ** 3) * 10) / 10,
      mem_total_gb: Math.round((memTotal / 1024 ** 3) * 10) / 10,
      cores: os.cpus().length,
      host: os.hostname(),
      run_location: 'host',
      note: '电脑实时遥测，非板端数据',
    },
    data_origin: 'live',
    delivery: 'realtime',
    seq,
    note: '近端主机遥测（真实数据，非板端）',
  };

  const res = await fetch(`${BASE}/api/ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ device_id: DEVICE, observations: [obs] }),
  });
  const j = await res.json();
  console.log(`[host] cpu=${obs.value_num}% mem=${obs.value_json.mem_pct}% accepted=${j.accepted}`);
  return j;
}

const t0 = Date.now();
do {
  try {
    await post();
  } catch (e) {
    console.error('[host] 上行失败：', e.message);
  }
  if (!DURATION) break;
  await new Promise((r) => setTimeout(r, INTERVAL));
} while (Date.now() - t0 < DURATION);
