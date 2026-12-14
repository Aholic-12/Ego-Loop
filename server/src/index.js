import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  db,
  upsertDevice,
  getDevice,
  listDevices,
  touchDevice,
  listObservations,
  listCommands,
  getCommand,
  listFeedback,
  allPrefs,
  insertFeedback,
  DATA_DIR,
} from './db.js';
import { nowIso, round } from './util.js';
import { ingestBatch, sensorStatus, SOURCE_META, ValidationError } from './domain/observation.js';
import {
  createCommand,
  cancelCommand,
  completeCommand,
  failCommand,
  pullNextCommand,
  markAccepted,
  commandTimeline,
  sweepExpired,
  ACTIONS,
  CommandError,
} from './domain/command.js';
import { snapshot, detectConflicts, setPreference, resetPreference, RULES_VERSION } from './domain/context.js';
import { handleText, nluLogs, INTENTS } from './domain/nlu.js';
import { captureSnapshot, infer, correctVision, visionLogs, analyzeRealImage, THRESHOLDS, MODEL_VERSION, VISION_ENDPOINT } from './domain/vision.js';
import { emitState, STATE_RECIPES, auditRecipes, feedbackFor, CHANNELS } from './domain/feedback.js';
import { metrics, latencyTable } from './domain/metrics.js';
import { renderMarkdown } from './md.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const WEB_DIR = path.join(ROOT, 'web');
const DOCS_DIR = path.join(ROOT, 'docs');
const WORKFLOW_DIR = path.join(ROOT, 'workflow');
const PORT = Number(process.env.PORT || 8787);

const DEVICE_ID = process.env.EGOLINK_DEVICE || 'egolink-dev-01';

/* ----------------------------- 启动初始化 ----------------------------- */
upsertDevice({
  device_id: DEVICE_ID,
  name: 'Ego Link 教学板 A',
  model: 'ESP32-S3 (N16R8)',
  fw_version: '1.4.0',
  caps: ['light', 'temp_hum', 'imu', 'button', 'led_rgb', 'buzzer', 'vibration', 'vision_snapshot'],
  online: false,
  clock_quality: 'synced',
});

/* -------------------------------- 工具 -------------------------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.ico': 'image/x-icon',
};

function send(res, status, body, headers = {}) {
  const isJson = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'content-type': isJson ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body, null, 2) : body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 12 * 1024 * 1024) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({ __raw: raw });
      }
    });
    req.on('error', reject);
  });
}

function serveFile(res, filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return send(res, 404, { error: 'not_found', path: filePath.replace(ROOT, '') });
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': ext === '.html' ? 'no-store' : 'max-age=60',
  });
  fs.createReadStream(filePath).pipe(res);
}

/* -------------------------------- 路由 -------------------------------- */
const routes = [];
const route = (method, pattern, handler) => routes.push({ method, pattern, handler });

route('GET', /^\/api\/health$/, () => ({
  ok: true,
  service: 'egolink-server',
  version: '1.7.0',
  rules_version: RULES_VERSION,
  vision_model: VISION_ENDPOINT ? MODEL_VERSION : 'stub-v0（链路）+ imgstat-v1（真实图像门控）',
  vision_endpoint: VISION_ENDPOINT ? 'configured' : 'stub',
  image_gate: 'imgstat-v1',
  now: nowIso(),
  device: DEVICE_ID,
}));

/** 一次取全页面所需状态 */
route('GET', /^\/api\/state$/, (req, m, url) => {
  const deviceId = url.searchParams.get('device') || DEVICE_ID;
  sweepExpired();
  const snap = snapshot(deviceId);
  return {
    ...snap,
    actions: Object.fromEntries(Object.entries(ACTIONS).map(([k, v]) => [k, { label: v.label, ttl_ms: v.ttlMs, params: v.params }])),
    commands: listCommands({ limit: 12, deviceId }).map((c) => ({
      ...c,
      timeline: commandTimeline(c.request_id),
    })),
    feedback: listFeedback({ limit: 24, deviceId }),
    vision_logs: visionLogs({ limit: 8 }),
    nlu_logs: nluLogs({ limit: 12 }),
    metrics: metrics(),
    preferences: allPrefs(),
    recipes: STATE_RECIPES,
    channels: CHANNELS,
    thresholds: THRESHOLDS,
    recipe_audit: auditRecipes(),
    devices: listDevices(),
  };
});

route('POST', /^\/api\/ingest$/, async (req) => {
  const body = await readBody(req);
  const deviceId = body.device_id || body?.observations?.[0]?.device_id || DEVICE_ID;
  touchDevice(deviceId, { online: true, rssi: body.rssi });
  const r = ingestBatch(body, { defaultOrigin: 'synthetic' });
  return r;
});

route('GET', /^\/api\/observations$/, (req, m, url) =>
  listObservations({
    limit: Number(url.searchParams.get('limit') || 50),
    source: url.searchParams.get('source') || undefined,
    deviceId: url.searchParams.get('device') || DEVICE_ID,
  })
);

route('POST', /^\/api\/commands$/, async (req) => {
  const body = await readBody(req);
  const deviceId = body.device_id || DEVICE_ID;
  const { command, deduped, dedupe_reason } = createCommand({
    deviceId,
    action: body.action,
    params: body.params || {},
    actor: body.actor || 'web',
    idempotencyKey: body.idempotency_key || null,
    ttlMs: body.ttl_ms || null,
    dedupeWindowMs: body.dedupe_window_ms ?? 1500,
  });
  emitState(deviceId, 'request_received', { requestId: command.request_id, triggerRef: 'web.create' });
  return { ok: true, deduped: !!deduped, dedupe_reason: dedupe_reason || null, command };
});

route('GET', /^\/api\/commands$/, (req, m, url) => {
  sweepExpired();
  return listCommands({
    limit: Number(url.searchParams.get('limit') || 20),
    deviceId: url.searchParams.get('device') || DEVICE_ID,
  });
});

route('GET', /^\/api\/commands\/([^/]+)$/, (req, m) => {
  sweepExpired(); // 读之前先清扫，避免页面看到「早已超时却仍排队」的假状态
  const c = getCommand(m[1]);
  if (!c) return { error: 'not_found' };
  return { ...c, timeline: commandTimeline(m[1]), feedback: feedbackFor(m[1]) };
});

route('POST', /^\/api\/commands\/([^/]+)\/cancel$/, async (req, m) => {
  const body = await readBody(req);
  const r = cancelCommand(m[1], { reason: body.reason || 'Web 端取消' });
  emitState(r.command.device_id, 'cancelled', { requestId: m[1], triggerRef: 'web.cancel' });
  return { ok: true, ...r };
});

route('POST', /^\/api\/commands\/([^/]+)\/accept$/, (req, m) => ({ ok: true, command: markAccepted(m[1]) }));

/** 设备取命令（板端轮询） */
route('GET', /^\/api\/device\/([^/]+)\/next-command$/, (req, m) => {
  touchDevice(m[1], { online: true });
  const cmd = pullNextCommand(m[1]);
  return { command: cmd, now: nowIso() };
});

/** 设备回执 */
route('POST', /^\/api\/device\/([^/]+)\/ack$/, async (req, m) => {
  const body = await readBody(req);
  const deviceId = m[1];
  touchDevice(deviceId, { online: true, rssi: body.rssi });
  const { request_id, state, result, error } = body;
  if (!request_id) return { ok: false, error: 'missing request_id' };
  if (state === 'completed') {
    const r = completeCommand(request_id, result || {}, { deviceId });
    if (!r.suppressed) {
      emitState(deviceId, 'capture_ok', { requestId: request_id, triggerRef: 'device.ack' });
    }
    return { ok: true, suppressed: r.suppressed, reason: r.reason || null, command: r.command };
  }
  if (state === 'failed') {
    const r = failCommand(request_id, { ...(error || {}), deviceId });
    emitState(deviceId, 'error', { requestId: request_id, triggerRef: 'device.ack' });
    return { ok: true, suppressed: r.suppressed, command: r.command };
  }
  return { ok: true, command: getCommand(request_id) };
});

route('POST', /^\/api\/chat$/, async (req) => {
  const body = await readBody(req);
  const deviceId = body.device_id || DEVICE_ID;
  const r = handleText(body.text || '', {
    deviceId,
    mode: body.mode === 'voice' ? 'voice' : 'text',
    conversationId: body.conversation_id || 'default',
  });
  return { ok: true, ...r, speak: r.reply, at: nowIso() };
});

route('POST', /^\/api\/vision\/capture$/, async (req) => {
  const body = await readBody(req);
  const deviceId = body.device_id || DEVICE_ID;
  const r = captureSnapshot(deviceId, { resolution: body.resolution || 'vga', sceneKey: body.scene || null });
  return { ok: true, ...r };
});

route('POST', /^\/api\/vision\/infer$/, async (req) => {
  const body = await readBody(req);
  return infer(body.device_id || DEVICE_ID, { observationId: body.observation_id || null });
});

/** 真实图像质量分析：接收 PNG base64，像素级判定画面可用性/遮挡 */
route('POST', /^\/api\/vision\/analyze$/, async (req) => {
  const body = await readBody(req);
  return analyzeRealImage(body.device_id || DEVICE_ID, {
    imageBase64: body.image_base64,
    capturedAt: body.captured_at || null,
    note: body.note || null,
  });
});

route('POST', /^\/api\/vision\/correct$/, async (req) => {
  const body = await readBody(req);
  return correctVision(Number(body.log_id), { correctLabel: body.correct_label, note: body.note || null });
});

route('POST', /^\/api\/corrections$/, async (req) => {
  const body = await readBody(req);
  db.prepare(`INSERT INTO corrections (at,target_ref,kind,value,note,actor) VALUES (?,?,?,?,?,?)`).run(
    nowIso(),
    body.target_ref || 'unknown',
    body.kind || 'note',
    body.value ?? null,
    body.note ?? null,
    body.actor || 'user'
  );
  return { ok: true, corrections: db.prepare('SELECT * FROM corrections ORDER BY id DESC LIMIT 20').all() };
});

route('POST', /^\/api\/prefs$/, async (req) => {
  const body = await readBody(req);
  if (body.reset) return { ok: true, ...resetPreference(body.key) };
  return { ok: true, ...setPreference(body.key, body.value, 'user') };
});

route('POST', /^\/api\/reminder\/trigger$/, async (req) => {
  const body = await readBody(req);
  const deviceId = body.device_id || DEVICE_ID;
  const r = emitState(deviceId, 'reminder', { triggerRef: body.trigger_ref || 'manual', message: body.message || null });
  return { ok: true, ...r };
});

route('POST', /^\/api\/sim\/device$/, async (req) => {
  const body = await readBody(req);
  const deviceId = body.device_id || DEVICE_ID;
  const online = !!body.online;
  touchDevice(deviceId, { online });
  if (!online) emitState(deviceId, 'offline', { triggerRef: 'sim.offline' });
  return { ok: true, device: getDevice(deviceId) };
});

route('GET', /^\/api\/metrics$/, (req, m, url) => metrics({ since: url.searchParams.get('since'), until: url.searchParams.get('until') }));
route('GET', /^\/api\/latency$/, () => latencyTable());

/**
 * 能力表（第 13 周「运行位置清单 / 本地与联网能力表」）。
 * available_offline 决定断网时页面该禁用哪些按钮，而不是靠文案口头声明。
 */
route('GET', /^\/api\/capabilities$/, () => ({
  local: [
    { name: '传感采集', run_location: 'device', available_offline: true, note: 'I2C/ADC 本地读取，不依赖网络' },
    { name: '按键与实体反馈', run_location: 'device', available_offline: true, note: 'GPIO 直连，LED/蜂鸣/振动' },
    { name: '本地轻量分类', run_location: 'device', available_offline: true, note: '阈值+轻量模型，断网仍给出结果' },
    { name: '本地缓存队列', run_location: 'device', available_offline: true, note: '保留原始采集时间，恢复后补传' },
  ],
  cloud: [
    { name: '远程采集指令下发', run_location: 'vps', available_offline: false, note: '需要 Web→VPS→设备链路' },
    { name: '视觉大模型推理', run_location: 'vps', available_offline: false, note: '需要 VISION_ENDPOINT' },
    { name: '自然语言理解', run_location: 'vps', available_offline: false, note: '需要服务端 NLU' },
    { name: '多端状态同步', run_location: 'vps', available_offline: false, note: '需要 WebSocket/轮询' },
    { name: '历史数据检索', run_location: 'vps', available_offline: false, note: 'SQLite 在 VPS 侧' },
  ],
}));

/** 补传缺失区间（第 14 周「报告缺失」） */
route('GET', /^\/api\/gaps$/, (req, m, url) => {
  const deviceId = url.searchParams.get('device') || DEVICE_ID;
  const rows = db
    .prepare(
      `SELECT record_id,captured_at,received_at,delivery,source FROM observations
       WHERE device_id=? ORDER BY captured_at ASC`
    )
    .all(deviceId);
  const gaps = [];
  for (let i = 1; i < rows.length; i++) {
    const d = new Date(rows[i].captured_at) - new Date(rows[i - 1].captured_at);
    if (d > 60_000) {
      gaps.push({
        from: rows[i - 1].captured_at,
        to: rows[i].captured_at,
        seconds: Math.round(d / 1000),
        after_record: rows[i - 1].record_id,
        before_record: rows[i].record_id,
        recovered_by_backfill: rows[i].delivery === 'backfill',
      });
    }
  }
  return { device_id: deviceId, gaps, count: gaps.length };
});

/** 测试原始记录：直接读 evidence/ 目录，保证页面展示的就是脚本产出的原始文件 */
route('GET', /^\/api\/evidence$/, () => {
  const dir = path.join(ROOT, 'evidence');
  const latest = path.join(dir, 'latest.json');
  const runs = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => /^run-.*\.json$/.test(f))
        .sort()
        .reverse()
        .slice(0, 10)
    : [];
  return {
    latest: fs.existsSync(latest) ? JSON.parse(fs.readFileSync(latest, 'utf8')) : null,
    runs: runs.map((f) => ({ file: f, mtime: fs.statSync(path.join(dir, f)).mtime.toISOString() })),
    raw_dir: 'evidence/raw/',
  };
});

route('GET', /^\/api\/docs$/, () => {
  if (!fs.existsSync(DOCS_DIR)) return { docs: [] };
  const walk = (dir, prefix = '') =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return walk(full, `${prefix}${e.name}/`);
      if (!e.name.endsWith('.md')) return [];
      const content = fs.readFileSync(full, 'utf8');
      const title = (content.match(/^#\s+(.+)$/m) || [, e.name])[1];
      const words = content.replace(/\s/g, '').length;
      return [{ slug: `${prefix}${e.name.replace(/\.md$/, '')}`, title, chars: words, group: prefix.replace(/\/$/, '') || 'root' }];
    });
  return { docs: walk(DOCS_DIR).sort((a, b) => a.slug.localeCompare(b.slug)) };
});

route('GET', /^\/api\/docs\/(.+)$/, (req, m) => {
  const slug = decodeURIComponent(m[1]);
  const file = path.join(DOCS_DIR, `${slug}.md`);
  if (!file.startsWith(DOCS_DIR) || !fs.existsSync(file)) return { error: 'not_found', slug };
  const md = fs.readFileSync(file, 'utf8');
  return { slug, title: (md.match(/^#\s+(.+)$/m) || [, slug])[1], html: renderMarkdown(md), chars: md.length };
});

/* ------------------------- 作业工作流（18 周档案） ------------------------- */
route('GET', /^\/api\/workflow$/, () => {
  const file = path.join(WORKFLOW_DIR, 'weeks.json');
  if (!fs.existsSync(file)) return { error: 'no_workflow', weeks: [], counts: {} };
  const wf = JSON.parse(fs.readFileSync(file, 'utf8'));
  const counts = { done: 0, partial: 0, pending: 0 };
  for (const w of wf.weeks || []) counts[w.status] = (counts[w.status] || 0) + 1;
  const verify = {};
  for (const w of wf.weeks || []) verify[w.verify] = (verify[w.verify] || 0) + 1;
  const hours = (wf.weeks || []).reduce(
    (a, w) => ({ th: a.th + (w.th || 0), pr: a.pr + (w.pr || 0) }),
    { th: 0, pr: 0 }
  );
  // 提交数实时读 git，不写死在 JSON 里，避免每次提交后又过期
  let commitsTotal = wf.commits_total || 12;
  try {
    commitsTotal = Number(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()) || commitsTotal;
  } catch {
    /* 非 git 目录时退回静态值 */
  }
  return {
    ...wf,
    counts,
    verify_counts: verify,
    total_weeks: (wf.weeks || []).length,
    hours_sum: { ...hours, total: hours.th + hours.pr },
    commits_total: commitsTotal,
    source: 'workflow/weeks.json',
  };
});

route('GET', /^\/api\/workflow\/(checklist|traceability|readme)$/, (req, m) => {
  const name = { checklist: 'checklist.md', traceability: 'traceability.md', readme: 'README.md' }[m[1]];
  const file = path.join(WORKFLOW_DIR, name);
  if (!fs.existsSync(file)) return { error: 'not_found', name };
  const md = fs.readFileSync(file, 'utf8');
  return { name, html: renderMarkdown(md), chars: md.length };
});

/* ------------------------------- 请求分发 ------------------------------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);

  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'content-type');
  res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') return send(res, 204, '');

  try {
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = pathname.match(r.pattern);
      if (m) {
        const out = await r.handler(req, m, url);
        return send(res, 200, out ?? { ok: true });
      }
    }
  } catch (e) {
    if (e instanceof CommandError) {
      return send(res, e.status || 400, { error: e.code, message: e.message, ...e.extra });
    }
    if (e instanceof ValidationError) {
      return send(res, 400, { error: e.code, message: e.message, field: e.field });
    }
    console.error('[error]', req.method, pathname, e);
    return send(res, 500, { error: 'internal_error', message: e.message });
  }

  // 静态资源
  if (pathname.startsWith('/frames/')) {
    return serveFile(res, path.join(DATA_DIR, 'frames', path.basename(pathname)));
  }
  if (pathname === '/console' || pathname === '/console.html') {
    return serveFile(res, path.join(WEB_DIR, 'console.html'));
  }
  if (pathname === '/dossier' || pathname === '/' || pathname === '/index.html') {
    return serveFile(res, path.join(WEB_DIR, 'index.html'));
  }
  if (pathname.startsWith('/assets/')) {
    const file = path.join(WEB_DIR, pathname.replace(/^\/+/, ''));
    if (!file.startsWith(WEB_DIR)) return send(res, 403, { error: 'forbidden' });
    return serveFile(res, file);
  }

  return send(res, 404, { error: 'not_found', path: pathname });
});

server.listen(PORT, () => {
  console.log(`Ego Link 服务已启动  http://localhost:${PORT}`);
  console.log(`  设备：${DEVICE_ID}   视觉模型：${MODEL_VERSION}`);
  console.log(`  数据目录：${DATA_DIR}`);
});

// 后台清扫过期命令
setInterval(() => {
  const e = sweepExpired();
  if (e.length) console.log(`[sweep] 过期命令 ${e.length} 条`);
}, 3000).unref();
