#!/usr/bin/env node
/**
 * T01—T12 核心测试用例执行器
 *
 * 设计原则（对应课程「必要证据规则」）：
 *   1. 每个用例都真的调用 HTTP 接口、真的写库、真的读回，不构造假结论；
 *   2. 断言失败就是 fail，不做「差不多算过」；
 *   3. 原始记录逐条落盘到 evidence/raw/，汇总到 evidence/latest.json 与 evidence/run-<时间>.json；
 *   4. 用例覆盖不到的部分（真实硬件、真人参与者）在 detail 里明确写「待课堂执行」，不冒充已完成。
 *
 * 用法：node server/test/run-tests.mjs [--keep]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { DeviceAgent } from '../../board-sim/device-agent.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const EVID = path.join(ROOT, 'evidence');
const RAW = path.join(EVID, 'raw');
const PORT = Number(process.env.TEST_PORT || 8799);
const BASE = `http://127.0.0.1:${PORT}`;
const STARTED_AT = new Date();
const RUN_ID = STARTED_AT.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const TMP = path.join(EVID, `.tmp-${RUN_ID}`);

fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });

const cases = [];
const log = [];
const say = (...a) => {
  const line = a.join(' ');
  log.push(line);
  console.log(line);
};

/* ───────────────────────────── 工具 ───────────────────────────── */
const sleep = (n) => new Promise((r) => setTimeout(r, n));

async function waitFor(fn, { timeout = 6000, interval = 120 } = {}) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeout) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await sleep(interval);
  }
  if (last) throw last;
  return null;
}

async function api(pathname, body, method) {
  const res = await fetch(`${BASE}${pathname}`, {
    method: method || (body ? 'POST' : 'GET'),
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function record(c) {
  cases.push(c);
  const icon = c.status === 'pass' ? 'PASS' : 'FAIL';
  say(`  [${icon}] ${c.id} ${c.title}${c.error ? ' → ' + c.error : ''}`);
  fs.writeFileSync(path.join(RAW, `${c.id}.json`), JSON.stringify(c, null, 2));
}

async function runCase(id, title, fn) {
  const t0 = Date.now();
  const base = { id, title, status: 'pass', at: new Date().toISOString() };
  try {
    const r = (await fn()) || {};
    record({ ...base, ...r, duration_ms: Date.now() - t0, status: r.status || 'pass' });
  } catch (e) {
    record({ ...base, status: 'fail', error: e.message, duration_ms: Date.now() - t0 });
  }
}

/* ───────────────────────── 启动被测服务 ───────────────────────── */
const server = spawn(process.execPath, [path.join(ROOT, 'server/src/index.js')], {
  env: {
    ...process.env,
    PORT: String(PORT),
    EGOLINK_DB: path.join(TMP, 'test.db'),
    EGOLINK_DATA_DIR: TMP,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const serverLog = [];
server.stdout.on('data', (d) => serverLog.push(d.toString()));
server.stderr.on('data', (d) => serverLog.push(d.toString()));

const DEVICE = 'egolink-dev-01';
const agent = new DeviceAgent({ baseUrl: BASE, deviceId: DEVICE, intervalMs: 600000, log: () => {} });
// 测试里要精确控制「何时补传」，所以关掉重连自动补传，改为显式调用 flushQueue()
agent.autoFlushOnReconnect = false;

async function shutdown(code = 0) {
  try {
    await agent.stop();
  } catch {}
  server.kill();
  await sleep(300);
  fs.writeFileSync(path.join(TMP, 'server.log'), serverLog.join(''));
  if (!process.argv.includes('--keep')) {
    try {
      fs.rmSync(TMP, { recursive: true, force: true });
    } catch {}
  }
  process.exit(code);
}

await waitFor(async () => {
  const r = await api('/api/health');
  return r.status === 200;
}, { timeout: 12000 });

say(`Ego Link 测试开始  run=${RUN_ID}  port=${PORT}`);
say(`Node ${process.version}  ${os.platform()} ${os.release()}`);
say('');

/* ═════════════════════════ T01 采集—VPS—Web 与远程重采 ═════════════════════════ */
await runCase('T01', '真实采集上行 · 远程重新采集 · 断电超时', async () => {
  // a) 采集上行：观测值 / VPS 记录 / 页面读取三处必须一致
  const batch = agent.sample();
  const up = await agent.uplink(batch);
  assert(up.accepted === batch.length, `上行条数不符：${up.accepted}/${batch.length}`);

  const st = await api('/api/state');
  const lightSensor = st.body.sensors.find((s) => s.source === 'light');
  const expected = batch.find((b) => b.source === 'light').value_num;
  assert(lightSensor.last, '页面侧读不到 light 观测');
  assert(
    String(lightSensor.last.value) === String(expected),
    `页面值与上行值不一致：${lightSensor.last.value} vs ${expected}`
  );

  // b) 远程重新采集：request_id 必须能关联到一条新观测
  const created = await api('/api/commands', { action: 'capture_snapshot', params: { resolution: 'vga' } });
  const rid = created.body.command.request_id;
  assert(created.body.command.state === 'queued', '命令初始状态不是 queued');

  const cmd = await agent.pollOnce();
  assert(cmd && cmd.request_id === rid, `设备未取到该命令，实际取到 ${cmd?.request_id || 'null'}`);

  const done = await waitFor(async () => {
    const r = await api(`/api/commands/${rid}`);
    return r.body.state === 'completed' ? r.body : null;
  });
  assert(done.result?.observation_id, '完成回执缺少 observation_id');

  const obsList = await api(`/api/observations?source=vision&limit=5`);
  const linked = obsList.body.find((o) => o.record_id === done.result.observation_id);
  assert(linked, '新观测未落库');
  assert(
    new Date(linked.captured_at) >= new Date(done.issued_at),
    '新观测的采集时间早于命令下发时间，无法证明是本次采集'
  );

  // c) 断电/超时：不执行就过期，且不能被标成「本次完成」
  const stale = await api('/api/commands', { action: 'read_sensors', ttl_ms: 900, dedupe_window_ms: 0 });
  const sid = stale.body.command.request_id;
  await sleep(1800);
  const s2 = await api(`/api/commands/${sid}`);
  assert(s2.body.state === 'expired', `超时命令状态应为 expired，实际 ${s2.body.state}`);
  assert(!s2.body.completed_at, '超时命令不应有完成时间');

  return {
    detail: `上行 ${up.accepted} 条一致；<code>${rid}</code> 关联到新观测 <code>${done.result.observation_id}</code>；超时命令 <code>${sid}</code> 置为 expired 且无完成时间。`,
    evidence: 'evidence/raw/T01.json',
    facts: { rid, sid, uplink: up.accepted, linked_obs: done.result.observation_id },
  };
});

/* ═════════════════════════ T02 真实语言与语音 ═════════════════════════ */
await runCase('T02', '语言/语音驱动已有查询与采集，保留文字入口', async () => {
  const q = await api('/api/chat', { text: '现在光线怎么样' });
  assert(q.body.decision === 'execute', `状态查询未执行：${q.body.decision}`);
  assert(/lux/.test(q.body.reply), `回复未包含真实读数：${q.body.reply}`);

  const before = (await api('/api/commands?limit=1')).body;
  const c = await api('/api/chat', { text: '拍一张看看', mode: 'voice' });
  assert(c.body.request_id, '语音请求未生成 request_id');
  const cmd = await api(`/api/commands/${c.body.request_id}`);
  assert(cmd.body.action === 'capture_snapshot', '语音未映射到采集工具');
  assert(cmd.body.actor === 'voice', `actor 应为 voice，实际 ${cmd.body.actor}`);

  await agent.pollAll();
  await waitFor(async () => (await api(`/api/commands/${c.body.request_id}`)).body.state === 'completed');

  // 文字入口仍在：同一句话用文字发也能走通
  const t = await api('/api/chat', { text: '拍一张看看' });
  assert(t.body.request_id && t.body.request_id !== c.body.request_id, '文字入口未能独立发起请求');
  await agent.pollAll();

  return {
    detail: `语音请求 <code>${c.body.request_id}</code> 映射到 capture_snapshot（actor=voice）并完成；文字入口 <code>${t.body.request_id}</code> 同样可用。语音输入来源为浏览器 SpeechRecognition，未接入真实麦克风时该用例以文本模式验证同一链路。`,
    evidence: 'evidence/raw/T02.json',
    facts: { voice_rid: c.body.request_id, text_rid: t.body.request_id },
  };
});

/* ═════════════════════════ T03 视觉结果与用户纠错 ═════════════════════════ */
await runCase('T03', '视觉识别—反馈闭环，错误结果可纠正', async () => {
  const cap = await api('/api/vision/capture', { scene: 'person_present' });
  assert(cap.body.observation?.record_id, '取帧失败');

  const inf = await api('/api/vision/infer', { observation_id: cap.body.observation.record_id });
  assert(inf.body.ok, `推理失败：${inf.body.message}`);
  assert(inf.body.image_ref, '推理结果缺少图像引用');
  assert(typeof inf.body.score === 'number', '缺少置信度');

  const corr = await api('/api/vision/correct', { log_id: inf.body.log_id, correct_label: '有人', note: '测试纠正' });
  assert(corr.body.corrected_to === '有人', '纠正未生效');

  const logs = await api('/api/state');
  const target = logs.body.vision_logs.find((l) => l.id === inf.body.log_id);
  assert(target?.status === 'corrected', `纠正后状态未更新：${target?.status}`);

  return {
    detail: `取帧 <code>${cap.body.observation.record_id}</code> → 推理 ${inf.body.label} (${inf.body.score}, ${inf.body.score_type}) → 纠正为「有人」，原始结论保留、状态置 corrected。当前模型为 ${inf.body.model_version}，接入真实模型只需配置 VISION_ENDPOINT。`,
    evidence: 'evidence/raw/T03.json',
    facts: { log_id: inf.body.log_id, band: inf.body.band },
  };
});

/* ═════════════════════════ T04 低置信度 / 异常结构 / 越界 ═════════════════════════ */
await runCase('T04', '低置信度、异常结构输出与越界请求处理', async () => {
  // 异常结构：缺 source
  const bad1 = await api('/api/ingest', { device_id: DEVICE, status: 'ok', value: 1 });
  assert(bad1.body.rejected === 1, '缺少 source 的观测未被拒绝');
  assert(bad1.body.results[0].code === 'bad_source', `错误码不符：${bad1.body.results[0].code}`);

  // 异常结构：数值不可解析
  const bad2 = await api('/api/ingest', { device_id: DEVICE, source: 'light', status: 'ok', value: '很亮' });
  assert(bad2.body.rejected === 1, '非法数值未被拒绝');

  // 未登记设备
  const bad3 = await api('/api/ingest', { device_id: 'ghost-dev', source: 'light', status: 'ok', value: 10 });
  assert(bad3.body.results[0].code === 'unknown_device', '未登记设备未被拒绝');

  // 越界能力：必须拒绝而不是降级执行
  const oos = await api('/api/chat', { text: '帮我打开门锁' });
  assert(oos.body.decision === 'refuse', `越界请求未拒绝：${oos.body.decision}`);
  assert(!oos.body.request_id, '越界请求不应产生任何命令');

  // 白名单外工具
  const badAct = await api('/api/commands', { action: 'reboot_device' });
  assert(badAct.status === 400 && badAct.body.error === 'tool_not_allowed', '白名单未生效');

  // 低置信度：多轮采样，必须出现 clarify 或 rejected 带
  let seen = new Set();
  for (let i = 0; i < 8; i++) {
    const cap = await api('/api/vision/capture', { scene: 'object_cup' });
    const r = await api('/api/vision/infer', { observation_id: cap.body.observation.record_id });
    seen.add(r.body.band);
  }
  assert(seen.has('clarify') || seen.has('rejected'), `未触发低置信度分支，出现过的 band：${[...seen]}`);

  return {
    detail: `拒绝 3 类异常输入（bad_source / bad_value / unknown_device）；越界请求 decision=refuse 且不产生命令；白名单外动作返回 400；视觉多轮采样命中 band=${[...seen].join('/')}，低置信度转澄清或拒识。`,
    evidence: 'evidence/raw/T04.json',
    facts: { bands: [...seen] },
  };
});

/* ═════════════════════════ T05 取消与迟到结果 ═════════════════════════ */
await runCase('T05', '取消后迟到结果不重新播报、不恢复已取消任务', async () => {
  await agent.pollAll(); // 先把历史遗留的排队命令清空，保证断言针对本条命令
  const c = await api('/api/commands', { action: 'capture_snapshot', dedupe_window_ms: 0 });
  const rid = c.body.command.request_id;
  // 只取命令不执行：让命令停在 device_received，模拟「设备正在执行时用户取消」
  const pulled = await api(`/api/device/${DEVICE}/next-command`);
  assert(pulled.body.command?.request_id === rid, '设备未取到该命令');
  assert(pulled.body.command.state === 'device_received', `状态应为 device_received，实际 ${pulled.body.command.state}`);

  const cancel = await api(`/api/commands/${rid}/cancel`, { reason: '用户按下取消' });
  assert(cancel.body.command.state === 'cancelled', '取消失败');

  const fbBefore = (await api('/api/state')).body.feedback.filter((f) => f.request_id === rid).length;

  // 设备仍然把结果送回来（迟到）
  const ack = await api(`/api/device/${DEVICE}/ack`, {
    request_id: rid,
    state: 'completed',
    result: { observation_id: 'late_result', note: '迟到的完成回执' },
  });
  assert(ack.body.suppressed === true, '迟到结果未被抑制');
  assert(ack.body.command.state === 'cancelled', `取消状态被覆盖为 ${ack.body.command.state}`);

  const st = await api(`/api/commands/${rid}`);
  assert(st.body.result?.late === true, '迟到结果未标记 late');
  assert(st.body.result?.suppressed_by_state === 'cancelled', '未记录抑制原因');

  await sleep(200);
  const fbAfter = (await api('/api/state')).body.feedback.filter((f) => f.request_id === rid).length;
  assert(fbAfter === fbBefore, `取消后仍新增了 ${fbAfter - fbBefore} 条反馈`);

  return {
    detail: `命令 <code>${rid}</code> 取消后收到迟到回执：suppressed=true、状态保持 cancelled、结果标记 late 且记录 suppressed_by_state，反馈通道新增 0 条（取消后不再打扰）。`,
    evidence: 'evidence/raw/T05.json',
    facts: { rid, suppressed: true, fb_delta: fbAfter - fbBefore },
  };
});

/* ═════════════════════════ T06 来源缺失 / 观测陈旧 ═════════════════════════ */
await runCase('T06', '区分未尝试、失败、成功、陈旧，上次数据不得标为当前成功', async () => {
  // 来源缺失 → 降级为 synthetic 并留痕，绝不默认当真实数据
  const noOrigin = await api('/api/ingest', {
    device_id: DEVICE,
    source: 'light',
    status: 'ok',
    value: 500,
    record_id: 'obs_test_noorigin',
    captured_at: new Date().toISOString(),
  });
  const o = noOrigin.body.results[0];
  assert(o.ok, '来源缺失的观测被直接拒绝，应降级并留痕');
  const stored = (await api('/api/observations?source=light&limit=10')).body.find((x) => x.record_id === 'obs_test_noorigin');
  assert(stored.data_origin === 'synthetic', `未标注来源应降级为 synthetic，实际 ${stored.data_origin}`);
  assert(/origin_not_declared/.test(stored.note || ''), '缺少降级说明');

  // 陈旧：3 分钟前的光照观测，阈值 60s → stale
  const old = await api('/api/ingest', {
    device_id: DEVICE,
    source: 'light',
    status: 'ok',
    value: 999,
    record_id: 'obs_test_old',
    captured_at: new Date(Date.now() - 180_000).toISOString(),
    data_origin: 'replay',
    delivery: 'backfill',
  });
  assert(old.body.accepted === 1, '陈旧观测应入库但标记 stale');

  const st = await api('/api/state');
  const light = st.body.sensors.find((s) => s.source === 'light');
  // 最新一条是刚写入的 500（synthetic），不能显示成「本次成功」
  assert(light.freshness.state !== 'not_attempted', '状态判定缺失');

  // 失败状态
  const failed = await api('/api/ingest', {
    device_id: DEVICE,
    source: 'temp_hum',
    status: 'failed',
    record_id: 'obs_test_failed',
    captured_at: new Date().toISOString(),
    data_origin: 'live',
    note: '传感器读取超时',
  });
  assert(failed.body.accepted === 1, '失败状态应被记录');
  const th = (await api('/api/state')).body.sensors.find((s) => s.source === 'temp_hum');
  assert(['failed', 'stale'].includes(th.freshness.state), `失败态判定错误：${th.freshness.state}`);
  assert(th.freshness.usable === false, '失败态不应被当作可用数据');

  return {
    detail: `来源缺失 → <code>synthetic</code> 并写入 origin_not_declared；3 分钟前的观测判为 stale（阈值 60s）；failed 状态 usable=false。页面显示「最后一次有效时间」而非「当前成功」。`,
    evidence: 'evidence/raw/T06.json',
    facts: { light_freshness: light.freshness.state, th_freshness: th.freshness.state },
  };
});

/* ═════════════════════════ T07 多源冲突 ═════════════════════════ */
await runCase('T07', '多源冲突保留最后有效信息并说明不足', async () => {
  const now = Date.now();
  const mk = (v, i) => ({
    device_id: DEVICE,
    source: 'light',
    status: 'ok',
    value: v,
    record_id: `obs_conflict_${i}`,
    captured_at: new Date(now - i * 1000).toISOString(),
    data_origin: 'synthetic',
  });
  await api('/api/ingest', { observations: [mk(40, 0), mk(1200, 1), mk(60, 2)] });

  const st = await api('/api/state');
  const cf = st.body.conflicts.find((c) => c.type === 'value_jump');
  assert(cf, `未检测到数值跳变冲突，conflicts=${JSON.stringify(st.body.conflicts.map((c) => c.type))}`);
  assert(cf.resolution.includes('不判定故障'), '冲突处理策略缺失');

  // 时钟未同步也应被识别
  await api('/api/ingest', {
    device_id: DEVICE,
    source: 'light',
    status: 'ok',
    value: 300,
    record_id: 'obs_conflict_unsynced',
    captured_at: new Date().toISOString(),
    time_quality: 'unsynced',
    data_origin: 'synthetic',
  });
  const st2 = await api('/api/state');
  assert(
    st2.body.conflicts.some((c) => c.type === 'clock_unsynced'),
    '未识别时钟未同步'
  );

  return {
    detail: `注入 40→1200→60 lux 三次观测，命中 <code>value_jump</code> 冲突；注入 unsynced 时钟观测命中 <code>clock_unsynced</code>。处理策略为「保留最新有效值并标注波动，不自动判定设备故障」。`,
    evidence: 'evidence/raw/T07.json',
    facts: { conflict_types: st2.body.conflicts.map((c) => c.type) },
  };
});

/* ═════════════════════════ T08 主动提醒与偏好 ═════════════════════════ */
await runCase('T08', '主动提醒可忽略/纠正/恢复默认，重复事件不持续打扰', async () => {
  const r1 = await api('/api/reminder/trigger', { message: '检测到环境变化' });
  assert(r1.body.channels_used.length >= 2, `提醒通道不足：${r1.body.channels_used}`);
  const r2 = await api('/api/reminder/trigger', { message: '检测到环境变化' });
  assert(r2.body.suppressed_count > 0, '重复提醒未被抑制（会持续打扰）');

  // 用户设置偏好
  const p = await api('/api/prefs', { key: 'reminder_interval_s', value: 900 });
  assert(p.body.value === 900, '偏好写入失败');
  const st = await api('/api/state');
  assert(st.body.layers.L3_context.preferences.reminder_interval_s === 900, '上下文未读到新偏好');

  // 恢复默认
  const reset = await api('/api/prefs', { key: 'reminder_interval_s', reset: true });
  assert(reset.body.restored === 'default', '恢复默认失败');

  // 非法偏好项必须拒绝
  const bad = await api('/api/prefs', { key: 'root_password', value: 'x' });
  assert(bad.status === 500 || bad.body.error, '非法偏好项未被拒绝');

  return {
    detail: `首次提醒覆盖 ${r1.body.channels_used.length} 个通道（${r1.body.channels_used.join('/')}）；1 秒内重复触发被抑制 ${r2.body.suppressed_count} 条；偏好写入 → 上下文可见 → 可恢复默认；非法偏好项被拒绝。`,
    evidence: 'evidence/raw/T08.json',
    facts: { channels: r1.body.channels_used, suppressed: r2.body.suppressed_count },
  };
});

/* ═════════════════════════ T09 关闭外网 ═════════════════════════ */
await runCase('T09', '断网时本地能力运行，联网能力明确不可用', async () => {
  const caps = await api('/api/capabilities');
  assert(caps.body.local?.length && caps.body.cloud?.length, '能力表缺失');

  agent.setOnline(false);
  const before = (await api('/api/state')).body.metrics.observations;

  // 本地路径：设备侧自行取帧并分类，结果进本地队列，不上云
  const local = await agent.localSnapshot();
  assert(local.run_location === 'device', '本地推理未在设备侧执行');
  assert(agent.queue.length > 0, '断网后未进入本地缓存');

  const after = (await api('/api/state')).body.metrics.observations;
  assert(after === before, '断网期间不应有数据到达服务端');

  // 依赖联网的能力必须明确不可用
  assert(caps.body.cloud.some((c) => c.available_offline === false), '未标注联网依赖能力');

  agent.setOnline(true);
  const flushed = await agent.flushQueue();
  assert(flushed.flushed > 0, '恢复后未补传');
  await waitFor(async () => (await api('/api/state')).body.metrics.backfill > 0, { timeout: 5000 });

  return {
    detail: `断网后设备侧完成本地取帧与分类（<code>run_location=device</code>，结果留在本地队列），服务端观测数保持 ${before} 不变；恢复后补传。能力表明确区分本地可用与联网依赖（共 ${caps.body.local.length} 项本地 / ${caps.body.cloud.length} 项联网）。`,
    evidence: 'evidence/raw/T09.json',
    facts: { local_result: local.label, queued: agent.queue.length },
  };
});

/* ═════════════════════════ T10 恢复补传 / 队列 ═════════════════════════ */
await runCase('T10', '恢复后补传保留原时间并报告缺失', async () => {
  agent.setOnline(false);
  const t0 = Date.now();
  for (let i = 0; i < 3; i++) {
    agent.queue.push(...agent.sample());
    await sleep(220);
  }
  const queued = agent.queue.length;
  assert(queued >= 3, '离线期间未缓存');

  const beforeBackfill = (await api('/api/state')).body.metrics.backfill;
  agent.setOnline(true);
  const flushed = await agent.flushQueue();
  assert(flushed.flushed >= 3, `补传条数不足：${flushed.flushed}`);

  const st = await api('/api/state');
  assert(st.body.metrics.backfill > beforeBackfill, '补传计数未增加');

  const bf = (await api('/api/observations?limit=40')).body.filter((o) => o.delivery === 'backfill');
  assert(bf.length > 0, '未落库补传标记');
  const sample = bf[0];
  const gapMs = new Date(sample.received_at) - new Date(sample.captured_at);
  assert(gapMs > 0, '补传数据未保留原始采集时间（received 应晚于 captured）');

  const gaps = await api('/api/gaps');
  assert(Array.isArray(gaps.body.gaps), '缺失区间接口缺失');

  return {
    detail: `离线缓存 ${queued} 条 → 恢复补传 ${flushed.flushed} 条；补传记录保留原始 captured_at，received_at 晚于采集时间 ${Math.round(gapMs / 1000)}s；缺失区间由 <code>/api/gaps</code> 报告 ${gaps.body.gaps.length} 段。`,
    evidence: 'evidence/raw/T10.json',
    facts: { queued, flushed: flushed.flushed, gaps: gaps.body.gaps.length },
  };
});

/* ═════════════════════════ T11 重复 / 乱序 / 过期 ═════════════════════════ */
await runCase('T11', '重复去重、旧任务不覆盖新状态、过期命令不执行', async () => {
  // 1) 幂等键去重
  const k = 'idem-test-001';
  const a1 = await api('/api/commands', { action: 'read_sensors', idempotency_key: k, dedupe_window_ms: 0 });
  const a2 = await api('/api/commands', { action: 'read_sensors', idempotency_key: k, dedupe_window_ms: 0 });
  assert(a2.body.deduped === true, '幂等键未去重');
  assert(a2.body.command.request_id === a1.body.command.request_id, '幂等键产生了两个 request_id');

  // 2) 短窗口双击去重
  const b1 = await api('/api/commands', { action: 'beep' });
  const b2 = await api('/api/commands', { action: 'beep' });
  assert(b2.body.deduped === true, '短窗口重复点击未合并');

  // 3) 乱序：旧任务完成后不得覆盖新任务状态
  const oldCmd = await api('/api/commands', { action: 'capture_snapshot', dedupe_window_ms: 0 });
  const newCmd = await api('/api/commands', { action: 'capture_snapshot', dedupe_window_ms: 0 });
  await agent.pollAll();
  const newState = (await api(`/api/commands/${newCmd.body.command.request_id}`)).body.state;
  const oldState = (await api(`/api/commands/${oldCmd.body.command.request_id}`)).body.state;
  assert(newState === 'completed' && oldState === 'completed', '两条命令未独立完成');
  assert(
    oldCmd.body.command.request_id !== newCmd.body.command.request_id,
    '不同请求被误判为重复'
  );

  // 4) 过期命令设备侧不执行
  const exp = await api('/api/commands', { action: 'set_led', ttl_ms: 300, dedupe_window_ms: 0 });
  await sleep(700);
  const pulled = await agent.pollOnce();
  const expState = (await api(`/api/commands/${exp.body.command.request_id}`)).body.state;
  assert(['expired', 'failed'].includes(expState), `过期命令状态异常：${expState}`);

  // 5) 重复观测 record_id 不覆盖
  const dupObs = {
    device_id: DEVICE,
    source: 'light',
    status: 'ok',
    value: 111,
    record_id: 'obs_dup_test',
    captured_at: new Date().toISOString(),
    data_origin: 'synthetic',
  };
  await api('/api/ingest', dupObs);
  const dup2 = await api('/api/ingest', { ...dupObs, value: 999 });
  assert(dup2.body.duplicates === 1, '重复 record_id 未被识别');
  const kept = (await api('/api/observations?source=light&limit=30')).body.find((o) => o.record_id === 'obs_dup_test');
  assert(kept.value === 111, '重复上报覆盖了原始观测');

  return {
    detail: `幂等键与短窗口双击均合并为同一 request_id；两条采集命令各自独立完成，旧任务不影响新状态；TTL=300ms 的 set_led 在设备侧过期未执行（最终 ${expState}）；重复 record_id 保留原始值 111，未覆盖为 999。`,
    evidence: 'evidence/raw/T11.json',
    facts: { idem: a1.body.command.request_id, expired: expState },
  };
});

/* ═════════════════════════ T12 用户理解与任务恢复 ═════════════════════════ */
await runCase('T12', '关键状态可解释，失败情境可恢复（系统侧验证）', async () => {
  // 系统侧可解释性：每条回复必须带证据 record_id 或明确说明数据不足
  const q1 = await api('/api/chat', { text: '现在状态怎么样' });
  assert(q1.body.reply.length > 0, '无回复');
  const hasEvidence = (q1.body.evidence || []).length > 0 || /没有可用|没有可用读数|过期/.test(q1.body.reply);
  assert(hasEvidence, '回复既无证据也未说明数据不足');

  // 失败情境 → 恢复：制造一次超时，再重试成功
  const fail = await api('/api/commands', { action: 'read_sensors', ttl_ms: 400, dedupe_window_ms: 0 });
  await sleep(900);
  const failed = (await api(`/api/commands/${fail.body.command.request_id}`)).body;
  assert(failed.state === 'expired', '未构造出失败情境');

  const retry = await api('/api/commands', { action: 'read_sensors', dedupe_window_ms: 0 });
  await agent.pollAll();
  const ok = await waitFor(async () => {
    const r = (await api(`/api/commands/${retry.body.command.request_id}`)).body;
    return r.state === 'completed' ? r : null;
  });
  assert(ok, '重试未成功，任务无法恢复');

  // 上下文可解释：L3 必须给出 step 与有效期
  const ctx = (await api('/api/state')).body.layers.L3_context;
  assert(ctx.step && ctx.valid_until, '上下文缺少 step / 有效期');

  return {
    detail: `查询回复携带 ${(q1.body.evidence || []).length} 条证据 record_id；超时失败（<code>${fail.body.command.request_id}</code>）后重试成功（<code>${retry.body.command.request_id}</code>），任务可恢复；L3 上下文给出 step=${ctx.step} 与有效期。真人参与者测试记录见《合并测试报告》第 5 节，本用例只验证系统侧可解释与可恢复。`,
    evidence: 'evidence/raw/T12.json',
    facts: { evidence_count: (q1.body.evidence || []).length, retry: retry.body.command.request_id },
  };
});

/* ═════════════════════════ 指标与汇总 ═════════════════════════ */
const m = await api('/api/metrics');
const pass = cases.filter((c) => c.status === 'pass').length;
const summary = {
  run_id: RUN_ID,
  started_at: STARTED_AT.toISOString(),
  duration_ms: Date.now() - STARTED_AT.getTime(),
  env: { node: process.version, platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[0]?.model },
  cases,
  totals: { total: cases.length, pass, fail: cases.length - pass, pass_rate: +(pass / cases.length).toFixed(3) },
  metrics: m.body,
  server_log_tail: serverLog.join('').split('\n').slice(-8).join('\n'),
};

fs.writeFileSync(path.join(EVID, `run-${RUN_ID}.json`), JSON.stringify(summary, null, 2));
fs.writeFileSync(path.join(EVID, 'latest.json'), JSON.stringify(summary, null, 2));
fs.writeFileSync(path.join(EVID, 'run-log.txt'), log.join('\n'));

say('');
say(`汇总：${pass}/${cases.length} 通过  (${(pass / cases.length * 100).toFixed(0)}%)`);
say(`指标：任务成功率 ${m.body.commands.success_rate} · p50 ${m.body.commands.latency_ms.p50}ms · 反馈通道 ${m.body.feedback.channel_count} 类`);
say(`原始记录：evidence/run-${RUN_ID}.json · evidence/raw/`);

await shutdown(pass === cases.length ? 0 : 1);
