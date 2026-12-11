import {
  listObservations,
  latestObservation,
  getDevice,
  allPrefs,
  getPref,
  db,
} from '../db.js';
import { sensorStatus, evaluateFreshness, formatValue, SOURCE_META } from './observation.js';
import { nowIso, ms, round } from '../util.js';

/**
 * 三层数据模型（第 11 周「三层数据对照」的实现）
 *   L1 原始观测 raw      —— 不可修改，带来源与时间质量
 *   L2 派生状态 derived  —— 由规则从 L1 计算，可被追溯
 *   L3 交互上下文 context —— 任务步骤、等待确认项、偏好、规则版本
 * 页面上的「可解释回复」必须能一路点回 L1 的具体 record_id，否则视为不合格回答。
 */
export const RULES_VERSION = 'rules-2026.12.1';

const LIGHT_BANDS = [
  { max: 10, label: '很暗', hint: '接近全黑' },
  { max: 80, label: '偏暗', hint: '室内弱光' },
  { max: 400, label: '适中', hint: '常规室内照明' },
  { max: 1500, label: '明亮', hint: '靠窗/强照明' },
  { max: Infinity, label: '很强', hint: '直射或户外' },
];

const TEMP_BANDS = [
  { max: 16, label: '偏冷' },
  { max: 24, label: '舒适' },
  { max: 28, label: '偏暖' },
  { max: Infinity, label: '偏热' },
];

const band = (bands, v) => bands.find((b) => v <= b.max) || bands[bands.length - 1];

/** L2：从 L1 派生可解释状态 */
export function deriveState(deviceId) {
  const light = latestObservation(deviceId, 'light');
  const th = latestObservation(deviceId, 'temp_hum');
  const imu = latestObservation(deviceId, 'imu');
  const vision = latestObservation(deviceId, 'vision');

  const derived = [];

  const lightFresh = evaluateFreshness(light);
  if (light && light.status === 'ok') {
    const b = band(LIGHT_BANDS, light.value_num ?? 0);
    derived.push({
      key: 'light_level',
      label: '光照等级',
      value: b.label,
      detail: b.hint,
      usable: lightFresh.usable,
      evidence: [light.record_id],
      rule: 'LIGHT_BANDS(lux)',
      freshness: lightFresh.state,
    });
  }

  const thFresh = evaluateFreshness(th);
  if (th && th.status === 'ok') {
    const temp = th.value_json?.temp_c ?? th.value_num;
    const hum = th.value_json?.humidity;
    if (Number.isFinite(temp)) {
      const b = band(TEMP_BANDS, temp);
      derived.push({
        key: 'thermal_comfort',
        label: '体感',
        value: b.label,
        detail: `${round(temp, 1)}°C${Number.isFinite(hum) ? ` / ${round(hum, 0)}%RH` : ''}`,
        usable: thFresh.usable,
        evidence: [th.record_id],
        rule: 'TEMP_BANDS(temp_c)',
        freshness: thFresh.state,
      });
    }
  }

  if (imu && imu.status === 'ok') {
    const tilt = imu.value_json?.tilt_deg ?? 0;
    derived.push({
      key: 'device_attitude',
      label: '设备姿态',
      value: tilt > 45 ? '倾斜/移动中' : '平稳放置',
      detail: `倾角 ${round(tilt, 1)}°`,
      usable: evaluateFreshness(imu).usable,
      evidence: [imu.record_id],
      rule: 'TILT_THRESHOLD(45°)',
      freshness: evaluateFreshness(imu).state,
    });
  }

  if (vision && vision.value_json) {
    const v = vision.value_json;
    derived.push({
      key: 'presence',
      label: '场景判断',
      value: v.label || '未知',
      detail: `score=${v.score ?? '—'} (${v.score_type || 'n/a'})，来源 ${vision.data_origin}`,
      usable: evaluateFreshness(vision).usable && (v.score ?? 0) >= 0.65,
      evidence: [vision.record_id],
      rule: 'VISION_THRESHOLD(0.65)',
      freshness: evaluateFreshness(vision).state,
      caveat: (v.score ?? 0) < 0.65 ? '置信度不足，不用于自动决策' : null,
    });
  }

  return derived;
}

/**
 * 冲突检测（第 11 周「冲突样例记录」、T07）
 * 原则：保留最后有效信息及其时间，说明信息不足，不自动判定设备故障。
 */
export function detectConflicts(deviceId) {
  const conflicts = [];
  const since = new Date(Date.now() - 5 * 60_000).toISOString();

  // 1) 同源短窗口内数值跳变过大（可能传感器抖动或重复上报）
  for (const source of ['light', 'temp_hum']) {
    const rows = db
      .prepare(
        `SELECT record_id,captured_at,value_num,value_json,data_origin FROM observations
         WHERE device_id=? AND source=? AND status='ok' AND captured_at>=?
         ORDER BY captured_at DESC LIMIT 6`
      )
      .all(deviceId, source, since);
    if (rows.length >= 2) {
      const vals = rows.map((r) => r.value_num ?? r.value_json?.temp_c).filter(Number.isFinite);
      if (vals.length >= 2) {
        const max = Math.max(...vals);
        const min = Math.min(...vals);
        const spread = max - min;
        const base = Math.max(Math.abs(min), 1);
        if (spread / base > 0.8) {
          conflicts.push({
            type: 'value_jump',
            source,
            label: `${SOURCE_META[source]?.label}短时跳变 ${round(spread / base * 100, 0)}%`,
            evidence: rows.slice(0, 2).map((r) => r.record_id),
            resolution: '保留最新有效值并标注波动，不判定故障',
            severity: 'info',
          });
        }
      }
    }
  }

  // 2) 时钟未同步 + 补传数据：时间先后不可完全信任
  const unsynced = db
    .prepare(
      `SELECT COUNT(*) AS n FROM observations WHERE device_id=? AND time_quality!='synced' AND captured_at>=?`
    )
    .get(deviceId, since);
  if (unsynced.n > 0) {
    conflicts.push({
      type: 'clock_unsynced',
      label: `${unsynced.n} 条观测的设备时钟未同步`,
      resolution: '按服务端接收时间排序，原始采集时间原样保留',
      severity: 'warn',
    });
  }

  // 3) 补传数据与实时数据混排：需要区分「何时采集」与「何时送达」
  const backfill = db
    .prepare(
      `SELECT COUNT(*) AS n FROM observations WHERE device_id=? AND delivery='backfill' AND received_at>=?`
    )
    .get(deviceId, since);
  if (backfill.n > 0) {
    conflicts.push({
      type: 'backfill_mixed',
      label: `${backfill.n} 条补传观测与实时观测混排`,
      resolution: '页面按 captured_at 排序并标注「补传」，指标计算区分原始时间与送达时间',
      severity: 'info',
    });
  }

  // 4) 视觉置信度不足但存在派生结论风险（以 vision_logs 为准，避免读到取帧记录本身）
  const vlog = db
    .prepare(`SELECT id,label,score,band,observation_id FROM vision_logs WHERE device_id=? ORDER BY id DESC LIMIT 1`)
    .get(deviceId);
  if (vlog && Number.isFinite(vlog.score) && vlog.score < 0.65) {
    conflicts.push({
      type: 'low_confidence_vision',
      label: `视觉置信度 ${vlog.score}（${vlog.label}）低于 0.65 门限`,
      evidence: [vlog.observation_id].filter(Boolean),
      resolution: '不自动执行动作，转为主动询问或请用户确认',
      severity: 'warn',
    });
  }

  return conflicts;
}

/** L3：交互上下文 */
export function buildContext(deviceId, { taskId = null } = {}) {
  const prefs = allPrefs();
  const openCmd = db
    .prepare(
      `SELECT request_id,action,state,issued_at,expires_at FROM commands
       WHERE device_id=? AND state IN ('queued','accepted','device_received','running')
       ORDER BY issued_at DESC LIMIT 1`
    )
    .get(deviceId);
  const pendingConfirm = db
    .prepare(
      `SELECT id,at,label,score,status FROM vision_logs
       WHERE device_id=? AND status='clarify' AND at >= ? ORDER BY id DESC LIMIT 1`
    )
    .get(deviceId, new Date(Date.now() - 10 * 60_000).toISOString());

  const prefsMap = Object.fromEntries(prefs.map((p) => [p.key, p.value]));
  const validUntil = new Date(
    Date.now() + (prefsMap.reminder_interval_s ?? 1800) * 1000
  ).toISOString();

  return {
    task_id: taskId || openCmd?.request_id || null,
    step: openCmd ? `waiting_${openCmd.state}` : 'idle',
    related_observations: listObservations({ deviceId, limit: 8 }).map((o) => o.record_id),
    updated_at: nowIso(),
    valid_until: validUntil,
    pending_confirm: pendingConfirm
      ? {
          kind: 'vision_label',
          ref: `vision_log:${pendingConfirm.id}`,
          label: pendingConfirm.label,
          score: pendingConfirm.score,
          asked_at: pendingConfirm.at,
        }
      : null,
    preferences: prefsMap,
    rules_version: RULES_VERSION,
    open_command: openCmd || null,
  };
}

/** 完整三层快照：供页面与 API 一次取全 */
export function snapshot(deviceId) {
  const device = getDevice(deviceId);
  const raw = listObservations({ deviceId, limit: 30 });
  return {
    device,
    layers: {
      L1_raw: {
        count: raw.length,
        items: raw.map((o) => ({
          record_id: o.record_id,
          source: o.source,
          captured_at: o.captured_at,
          received_at: o.received_at,
          time_quality: o.time_quality,
          data_origin: o.data_origin,
          delivery: o.delivery,
          status: o.status,
          value: o.value,
          unit: o.unit,
          note: o.note,
        })),
      },
      L2_derived: deriveState(deviceId),
      L3_context: buildContext(deviceId),
    },
    sensors: sensorStatus(deviceId),
    conflicts: detectConflicts(deviceId),
    generated_at: nowIso(),
  };
}

/** 偏好读写（第 12 周「用户纠错影响后续提醒」） */
export function setPreference(key, value, source = 'user') {
  const allowed = ['reminder_enabled', 'reminder_interval_s', 'vision_threshold', 'quiet_hours'];
  if (!allowed.includes(key)) {
    throw new Error(`不支持的偏好项：${key}，允许项为 ${allowed.join(', ')}`);
  }
  db.prepare(
    `INSERT INTO preferences (key,value,source,updated_at) VALUES (?,?,?,?)
     ON CONFLICT(key) DO UPDATE SET value=excluded.value, source=excluded.source, updated_at=excluded.updated_at`
  ).run(key, JSON.stringify(value), source, nowIso());
  return { key, value, source, updated_at: nowIso() };
}

export function resetPreference(key) {
  db.prepare('DELETE FROM preferences WHERE key=?').run(key);
  return { key, restored: 'default' };
}

/** 供 NLU 引用：一句话概括当前最可信状态 */
export function summarize(deviceId) {
  const sensors = sensorStatus(deviceId);
  const okOnes = sensors.filter((s) => s.freshness.state === 'ok');
  if (!okOnes.length) {
    return {
      text: '目前没有可用的实时数据，最近一次采集已过期或未成功。',
      evidence: [],
      confidence: 0.2,
    };
  }
  const parts = okOnes.map((s) => `${s.label} ${s.display}`);
  return {
    text: parts.join('，') + '。',
    evidence: okOnes.map((s) => s.last.record_id),
    confidence: 0.9,
  };
}

export { getPref, formatValue, evaluateFreshness, ms };
