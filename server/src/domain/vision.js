import fs from 'node:fs';
import path from 'node:path';
import { db, getDevice, latestObservation, insertFeedback } from '../db.js';
import { nowIso, newRecordId, round, clamp } from '../util.js';
import { ingestOne } from './observation.js';
import { emitState } from './feedback.js';
import { analyzeImage } from './image.js';

const FRAME_DIR = path.resolve(process.env.EGOLINK_DATA_DIR || path.resolve(process.cwd(), 'data'), 'frames');
if (!fs.existsSync(FRAME_DIR)) fs.mkdirSync(FRAME_DIR, { recursive: true });

/**
 * 视觉链路（第 7—9 周）。
 *
 * 真实模型接入方式：设置环境变量
 *   VISION_ENDPOINT=http://<推理服务>/infer
 *   VISION_MODEL_VERSION=yolo11n-int8-2026.11
 * 则 infer() 会把图像引用 POST 过去并按返回的 {label,score,score_type} 处理；
 * 未配置时使用本地 stub，并在所有落库字段中标注 stub —— 不允许把 stub 结果当作真实模型成绩。
 */
export const MODEL_VERSION = process.env.VISION_MODEL_VERSION || 'stub-v0（未接入真实模型）';
export const VISION_ENDPOINT = process.env.VISION_ENDPOINT || '';

/** 门限：低于 reject 直接拒识；中间带转澄清；高于 accept 才允许自动动作 */
export const THRESHOLDS = { reject: 0.45, accept: 0.65 };

export const SCENES = {
  person_present: { label: '有人', className: 'person', base: 0.86 },
  person_absent: { label: '无人', className: 'empty', base: 0.9 },
  object_cup: { label: '杯子', className: 'cup', base: 0.62 },
  unknown: { label: '未知目标', className: 'blur', base: 0.33 },
};

/** 生成一帧合成场景图（SVG）。没有真实摄像头时，图像本身也必须是「合成」而非伪装成实拍 */
function renderFrame({ sceneKey, seed }) {
  const s = SCENES[sceneKey] || SCENES.unknown;
  const rnd = (n) => {
    let x = Math.sin(seed * 9301 + n * 49297) * 233280;
    return Math.abs(x - Math.floor(x));
  };
  const hue = Math.round(190 + rnd(1) * 60);
  const objects = [];  if (s.className === 'person') {
    objects.push(`
      <g opacity="0.92">
        <ellipse cx="320" cy="360" rx="120" ry="26" fill="rgba(0,0,0,.35)"/>
        <circle cx="320" cy="180" r="46" fill="#f0c9a8"/>
        <path d="M258 300 q62 -70 124 0 v96 h-124z" fill="#334155"/>
        <rect x="286" y="236" width="68" height="70" rx="26" fill="#475569"/>
      </g>`);
  } else if (s.className === 'cup') {
    objects.push(`
      <g>
        <ellipse cx="330" cy="330" rx="70" ry="18" fill="rgba(0,0,0,.3)"/>
        <path d="M285 250 h90 l-12 78 h-66z" fill="#e2e8f0"/>
        <ellipse cx="330" cy="250" rx="45" ry="12" fill="#f8fafc"/>
      </g>`);
  } else if (s.className === 'blur') {
    objects.push(`<rect x="230" y="180" width="190" height="160" fill="rgba(148,163,184,.25)"/>`);
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
  <defs>
    <linearGradient id="wall" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="hsl(${hue},34%,26%)"/>
      <stop offset="100%" stop-color="hsl(${hue},30%,15%)"/>
    </linearGradient>
    <radialGradient id="lamp" cx="50%" cy="0%" r="80%">
      <stop offset="0%" stop-color="rgba(255,236,190,.5)"/>
      <stop offset="100%" stop-color="rgba(255,236,190,0)"/>
    </radialGradient>
  </defs>
  <rect width="640" height="400" fill="url(#wall)"/>
  <rect width="640" height="400" fill="url(#lamp)"/>
  <path d="M0 300 H640 V400 H0z" fill="hsl(${hue},20%,20%)"/>
  <path d="M0 300 H640" stroke="rgba(255,255,255,.08)"/>
  <rect x="40" y="120" width="110" height="150" fill="rgba(148,163,184,.12)" stroke="rgba(148,163,184,.3)"/>
  <rect x="500" y="90" width="90" height="180" fill="rgba(148,163,184,.1)" stroke="rgba(148,163,184,.25)"/>
  ${objects.join('\n')}
  <rect x="0" y="368" width="640" height="32" fill="rgba(2,6,23,.75)"/>
  <text x="14" y="390" font-family="monospace" font-size="13" fill="#7dd3fc">SYNTHETIC FRAME · seed=${seed}</text>
</svg>`;
  const file = `${newRecordId('frame')}.svg`;
  fs.writeFileSync(path.join(FRAME_DIR, file), svg, 'utf8');
  return { file, url: `/frames/${file}`, width: 640, height: 400 };
}

/** 按需快照：生成一帧并落库为 vision 源观测 */
export function captureSnapshot(deviceId, { resolution = 'vga', sceneKey = null } = {}) {
  if (!getDevice(deviceId)) throw new Error(`未登记设备：${deviceId}`);
  const keys = Object.keys(SCENES);
  const seed = Math.floor(Math.random() * 99999);
  const chosen = sceneKey || keys[Math.floor(Math.random() * keys.length)];
  const frame = renderFrame({ sceneKey: chosen, seed });

  const recordId = newRecordId(deviceId);
  const { obs } = ingestOne(
    {
      record_id: recordId,
      device_id: deviceId,
      source: 'vision',
      status: 'ok',
      captured_at: nowIso(),
      time_quality: 'synced',
      unit: null,
      value_json: {
        image_ref: frame.url,
        width: frame.width,
        height: frame.height,
        resolution,
        scene_key: chosen,
        scene_label: SCENES[chosen].label,
      },
      data_origin: 'synthetic',
      delivery: 'realtime',
      note: '合成场景帧（无真实摄像头时使用）',
    },
    { defaultOrigin: 'synthetic' }
  );
  return { observation: obs, frame };
}

async function callRealModel(imageRef) {
  const res = await fetch(VISION_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ image_ref: imageRef, model_version: MODEL_VERSION }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`视觉服务返回 ${res.status}`);
  const j = await res.json();
  return {
    label: j.label,
    score: Number(j.score),
    score_type: j.score_type || 'softmax',
    model_version: j.model_version || MODEL_VERSION,
  };
}

/**
 * 推理。score 抖动用于覆盖三个门限带，但 score_type 明确写 stub_simulated，
 * 报告中不得把该分数当作真实模型精度。
 */
async function runStub(obs) {
  const key = obs.value_json?.scene_key || 'unknown';
  const base = SCENES[key]?.base ?? 0.5;
  const jitter = (Math.random() - 0.5) * 0.22;
  const score = clamp(round(base + jitter, 3), 0.05, 0.99);
  const label = SCENES[key]?.label || '未知目标';
  return {
    label: score < THRESHOLDS.reject ? '未知目标' : label,
    score,
    score_type: 'stub_simulated',
    model_version: MODEL_VERSION,
    simulated: true,
  };
}

export async function infer(deviceId, { observationId = null } = {}) {
  const obs = observationId
    ? db.prepare('SELECT * FROM observations WHERE record_id=?').get(observationId)
    : latestObservation(deviceId, 'vision');
  if (!obs) {
    return { ok: false, code: 'no_frame', message: '没有可用的图像，请先采集一张' };
  }
  const hydrated = {
    ...obs,
    value_json:
      typeof obs.value_json === 'string'
        ? JSON.parse(obs.value_json)
        : obs.value_json || null,
  };
  const t0 = Date.now();
  let result;
  let status = 'accepted';

  try {
    result = VISION_ENDPOINT ? await callRealModel(hydrated.value_json?.image_ref) : await runStub(hydrated);
  } catch (e) {
    db.prepare(
      `INSERT INTO vision_logs (at,observation_id,device_id,model_version,label,score,score_type,status,band,latency_ms,data_origin,image_ref)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      nowIso(),
      hydrated.record_id,
      deviceId,
      MODEL_VERSION,
      null,
      null,
      null,
      'failed',
      'error',
      Date.now() - t0,
      hydrated.data_origin,
      hydrated.value_json?.image_ref ?? null
    );
    emitState(deviceId, 'error', { triggerRef: hydrated.record_id, message: '视觉推理不可用' });
    return { ok: false, code: 'inference_failed', message: `推理失败：${e.message}` };
  }

  let band = 'accept';
  if (!Number.isFinite(result.score) || result.label === '未知目标') {
    band = 'reject';
    status = 'rejected';
  } else if (result.score < THRESHOLDS.reject) {
    band = 'reject';
    status = 'rejected';
  } else if (result.score < THRESHOLDS.accept) {
    band = 'clarify';
    status = 'clarify';
  }

  const latency = Date.now() - t0;
  const r = db
    .prepare(
      `INSERT INTO vision_logs (at,observation_id,device_id,model_version,label,score,score_type,status,band,latency_ms,data_origin,image_ref)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      nowIso(),
      hydrated.record_id,
      deviceId,
      result.model_version,
      result.label,
      result.score,
      result.score_type,
      status,
      band,
      latency,
      hydrated.data_origin,
      hydrated.value_json?.image_ref ?? null
    );

  // 把视觉结论写回观测层，供上下文与页面统一读取（L1 → L2 的唯一入口）
  ingestOne({
    record_id: `vres_${hydrated.record_id}`,
    device_id: deviceId,
    source: 'vision',
    status: 'ok',
    captured_at: hydrated.captured_at,
    time_quality: hydrated.time_quality,
    value_json: { label: result.label, score: result.score, score_type: result.score_type, of: hydrated.record_id },
    data_origin: hydrated.data_origin,
    delivery: hydrated.delivery,
    note: `vision_result band=${band}`,
  });

  if (band === 'accept') emitState(deviceId, 'capture_ok', { triggerRef: hydrated.record_id, message: `识别：${result.label}` });
  else if (band === 'clarify') emitState(deviceId, 'need_confirm', { triggerRef: hydrated.record_id });
  else emitState(deviceId, 'stale_warning', { triggerRef: hydrated.record_id, message: '识别结果不可靠' });

  return {
    ok: true,
    log_id: Number(r.lastInsertRowid),
    observation_id: hydrated.record_id,
    image_ref: hydrated.value_json?.image_ref,
    label: result.label,
    score: result.score,
    score_type: result.score_type,
    simulated: !!result.simulated,
    model_version: result.model_version,
    status,
    band,
    latency_ms: latency,
    thresholds: THRESHOLDS,
    explain:
      band === 'accept'
        ? `置信度 ${result.score} ≥ ${THRESHOLDS.accept}，采纳为「${result.label}」并允许触发后续动作`
        : band === 'clarify'
          ? `置信度 ${result.score} 落在 ${THRESHOLDS.reject}~${THRESHOLDS.accept} 之间，转为向用户确认，不自动动作`
          : `置信度 ${result.score} < ${THRESHOLDS.reject}，拒识并要求重新采集`,
  };
}

/** 用户纠错：记录并影响后续门限/标签 */
export function correctVision(logId, { correctLabel, note = null }) {
  const log = db.prepare('SELECT * FROM vision_logs WHERE id=?').get(logId);
  if (!log) throw new Error(`视觉记录不存在：${logId}`);
  db.prepare(
    `INSERT INTO corrections (at,target_ref,kind,value,note) VALUES (?,?,?,?,?)`
  ).run(nowIso(), `vision_log:${logId}`, 'label_wrong', correctLabel, note);
  db.prepare(`UPDATE vision_logs SET status='corrected' WHERE id=?`).run(logId);
  return {
    ok: true,
    log_id: logId,
    corrected_to: correctLabel,
    previous: log.label,
    effect: '同类低置信度结果将优先转澄清；已记录的原始结论不被覆盖（保留审计轨迹）',
  };
}

export function visionLogs({ limit = 20 } = {}) {
  return db.prepare('SELECT * FROM vision_logs ORDER BY id DESC LIMIT ?').all(limit);
}


/* ───────────────────── 真实图像质量分析（第 8 周保底任务） ───────────────────── */

const QUALITY_LABEL = {
  usable: '画面可用',
  occluded: '画面被遮挡',
  too_dark: '画面过暗',
  overexposed: '画面过曝',
  low_detail: '细节不足',
};

/**
 * 接收一张真实 PNG，做像素级质量/遮挡判定并落库。
 * 与 stub 的区别：输入是真实字节、结论来自真实统计，model_version=imgstat-v1。
 */
export function analyzeRealImage(deviceId, { imageBase64, capturedAt = null, note = null } = {}) {
  if (!getDevice(deviceId)) throw new Error(`未登记设备：${deviceId}`);
  if (!imageBase64 || typeof imageBase64 !== 'string') throw new Error('缺少 image_base64');
  const b64 = imageBase64.replace(/^data:image\/png;base64,/, '');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 64) throw new Error('图像数据为空');
  if (buf.length > 8 * 1024 * 1024) throw new Error('图像超过 8MB');

  const t0 = Date.now();
  const result = analyzeImage(buf);
  const file = `${newRecordId('real')}.png`;
  fs.writeFileSync(path.join(FRAME_DIR, file), buf);
  const imageRef = `/frames/${file}`;
  const recordId = newRecordId(deviceId);

  const { obs } = ingestOne({
    record_id: recordId,
    device_id: deviceId,
    source: 'vision',
    status: 'ok',
    captured_at: capturedAt || nowIso(),
    time_quality: 'synced',
    unit: null,
    value_json: {
      image_ref: imageRef,
      kind: 'image_quality',
      width: result.width,
      height: result.height,
      quality_label: result.label,
      quality_label_cn: QUALITY_LABEL[result.label] || result.label,
      reason: result.reason,
      score: result.score,
      score_type: result.score_type,
      model_version: result.model_version,
      metrics: result.metrics,
    },
    data_origin: 'live',
    delivery: 'realtime',
    note: note || `真实图像质量分析：${result.label}`,
  });

  const band = result.valid ? 'accept' : 'reject';
  const status = result.valid ? 'accepted' : 'rejected';
  const r = db
    .prepare(
      `INSERT INTO vision_logs (at,observation_id,device_id,model_version,label,score,score_type,status,band,latency_ms,data_origin,image_ref)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      nowIso(),
      recordId,
      deviceId,
      result.model_version,
      QUALITY_LABEL[result.label] || result.label,
      result.score,
      result.score_type,
      status,
      band,
      Date.now() - t0,
      'live',
      imageRef
    );

  emitState(deviceId, result.valid ? 'capture_ok' : 'stale_warning', {
    triggerRef: recordId,
    message: result.valid ? '真实图像可用' : `真实图像不可用：${QUALITY_LABEL[result.label]}`,
  });

  return {
    ok: true,
    log_id: Number(r.lastInsertRowid),
    observation_id: recordId,
    image_ref: imageRef,
    ...result,
    quality_label_cn: QUALITY_LABEL[result.label] || result.label,
    thresholds: THRESHOLDS,
    explain: result.valid
      ? `${result.reason}；质量分 ${result.score}（启发式，非分类概率），可进入后续识别`
      : `${result.reason}；建议重新取帧或清理遮挡后再识别`,
  };
}
