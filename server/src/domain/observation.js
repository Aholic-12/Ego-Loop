import { getDevice, insertObservation, getObservation, latestObservation } from '../db.js';
import { nowIso, ms, clamp, round } from '../util.js';

/**
 * 传感源元数据：单位、量程、陈旧阈值。
 * 陈旧阈值直接来自第 10 周「区分传感器观测与当前状态」的判定规则，
 * 页面上显示的「有效 / 陈旧 / 无数据」全部由此表驱动，避免前后端口径不一致。
 */
export const SOURCE_META = {
  light: { label: '环境光', unit: 'lux', range: [0, 120000], staleMs: 60_000 },
  temp_hum: { label: '温湿度', unit: '°C / %RH', range: [-10, 60], staleMs: 120_000 },
  imu: { label: '姿态', unit: 'g', range: [-16, 16], staleMs: 30_000 },
  button: { label: '按键', unit: null, range: null, staleMs: 300_000 },
  vision: { label: '视觉', unit: null, range: null, staleMs: 180_000 },
  system: { label: '设备状态', unit: null, range: null, staleMs: 60_000 },
  host: { label: '主机负载', unit: '%', range: [0, 100], staleMs: 15_000 },
};

export const VALID_ORIGINS = ['live', 'replay', 'synthetic'];
export const VALID_STATUS = ['ok', 'failed', 'unknown'];
export const VALID_TIME_QUALITY = ['synced', 'unsynced', 'estimated'];

export class ValidationError extends Error {
  constructor(code, message, field) {
    super(message);
    this.code = code;
    this.field = field;
  }
}

/**
 * 观测入库前的结构化校验。
 * 第 4 周「结构化校验、歧义与无响应记录」与第 8 周「异常结构输出」共用此函数，
 * 保证「不合规的输入不会污染状态层」这一条在代码层面成立，而不是靠文档声明。
 */
export function normalizeObservation(raw, { defaultOrigin } = {}) {
  if (!raw || typeof raw !== 'object') throw new ValidationError('bad_body', '请求体不是对象');
  const deviceId = String(raw.device_id || '').trim();
  if (!deviceId) throw new ValidationError('missing_device', '缺少 device_id', 'device_id');

  const device = getDevice(deviceId);
  if (!device) throw new ValidationError('unknown_device', `未登记设备：${deviceId}`, 'device_id');

  const source = String(raw.source || '').trim();
  if (!SOURCE_META[source]) {
    throw new ValidationError('bad_source', `未知传感源：${source}`, 'source');
  }

  const status = String(raw.status || 'ok');
  if (!VALID_STATUS.includes(status)) {
    throw new ValidationError('bad_status', `未知采集状态：${status}`, 'status');
  }

  const declaredOrigin = raw.data_origin || raw.dataOrigin || '';
  const origin = String(declaredOrigin || defaultOrigin || '');
  if (!declaredOrigin || !VALID_ORIGINS.includes(origin)) {
    // 来源未标注时绝不允许「默认当作真实数据」，统一降级为 synthetic 并在 note 留痕
    raw.__origin_missing = true;
  }

  const capturedRaw = raw.captured_at || raw.capturedAt || nowIso();
  const capturedMs = ms(capturedRaw);
  if (!Number.isFinite(capturedMs)) {
    throw new ValidationError('bad_time', '采集时间不可解析', 'captured_at');
  }

  let timeQuality = String(raw.time_quality || device.clock_quality || 'unsynced');
  if (!VALID_TIME_QUALITY.includes(timeQuality)) timeQuality = 'unsynced';
  const driftMs = Date.now() - capturedMs;
  if (driftMs < -5 * 60_000) {
    // 设备时钟快于服务端 5 分钟以上：标记未同步，不静默采信
    timeQuality = 'unsynced';
  }

  let valueNum = raw.value_num ?? raw.value;
  let valueJson = raw.value_json ?? null;
  if (typeof valueNum === 'object' && valueNum !== null) {
    valueJson = valueNum;
    valueNum = null;
  }
  if (valueNum !== undefined && valueNum !== null) {
    valueNum = Number(valueNum);
    if (!Number.isFinite(valueNum)) {
      throw new ValidationError('bad_value', '数值不可解析', 'value');
    }
  }

  const meta = SOURCE_META[source];
  let note = raw.note ?? null;
  if (meta.range && valueNum !== null && status === 'ok') {
    const [lo, hi] = meta.range;
    if (valueNum < lo || valueNum > hi) {
      // 超量程不丢弃，但标记为可疑，交由状态层决定是否采信
      note = `${note ? note + ' | ' : ''}out_of_range(${lo}~${hi})`;
      raw.__out_of_range = true;
    }
  }
  if (raw.__origin_missing) {
    note = `${note ? note + ' | ' : ''}origin_not_declared→synthetic`;
  }

  const recordId = raw.record_id || raw.recordId || `obs_srv_${Math.random().toString(16).slice(2, 10)}`;

  return {
    record_id: recordId,
    device_id: deviceId,
    source,
    captured_at: new Date(capturedMs).toISOString(),
    time_quality: timeQuality,
    received_at: nowIso(),
    unit: raw.unit ?? meta.unit ?? null,
    status,
    value_num: valueNum ?? null,
    value_json: valueJson,
    data_origin: VALID_ORIGINS.includes(origin) ? origin : 'synthetic',
    delivery: raw.delivery === 'backfill' ? 'backfill' : 'realtime',
    batch_id: raw.batch_id ?? null,
    seq: Number.isFinite(raw.seq) ? raw.seq : null,
    note,
    __out_of_range: !!raw.__out_of_range,
    __origin_missing: !!raw.__origin_missing,
  };
}

/**
 * 单条观测入库。返回 { stored, duplicate, obs }。
 * 重复 record_id 视为重传（第 14 周补传、第 15 周去重共用同一入口），不覆盖原始记录。
 */
export function ingestOne(raw, opts = {}) {
  const obs = normalizeObservation(raw, opts);
  const stored = insertObservation(obs);
  return {
    stored,
    duplicate: !stored,
    obs: stored ? getObservation(obs.record_id) : getObservation(obs.record_id),
    flags: {
      out_of_range: obs.__out_of_range,
      origin_not_declared: obs.__origin_missing,
      clock_unsynced: obs.time_quality !== 'synced',
      backfill: obs.delivery === 'backfill',
    },
  };
}

export function ingestBatch(payload, opts = {}) {
  const items = Array.isArray(payload) ? payload : payload?.observations || [payload];
  const results = [];
  for (const item of items) {
    try {
      results.push({ ok: true, ...ingestOne(item, opts) });
    } catch (e) {
      results.push({
        ok: false,
        code: e.code || 'error',
        message: e.message,
        field: e.field,
        record_id: item?.record_id ?? null,
      });
    }
  }
  return {
    accepted: results.filter((r) => r.ok && r.stored).length,
    duplicates: results.filter((r) => r.ok && r.duplicate).length,
    rejected: results.filter((r) => !r.ok).length,
    results,
  };
}

/**
 * 观测有效性判定（第 6 周 T06 的核心）：
 * 明确区分 未尝试 / 失败 / 成功 / 陈旧，禁止把「上次的数据」标成「本次成功」。
 */
export function evaluateFreshness(obs, { ref = Date.now(), requestId = null } = {}) {
  if (!obs) return { state: 'not_attempted', label: '未采集', usable: false };
  const meta = SOURCE_META[obs.source] || { staleMs: 60_000 };
  const ageMs = ref - ms(obs.captured_at);
  if (obs.status === 'failed') {
    return {
      state: 'failed',
      label: '采集失败',
      usable: false,
      age_ms: ageMs,
      record_id: obs.record_id,
      detail: obs.note || '设备报告采集失败',
    };
  }
  if (obs.status === 'unknown') {
    return {
      state: 'unknown',
      label: '状态未知',
      usable: false,
      age_ms: ageMs,
      record_id: obs.record_id,
      detail: obs.note || '设备未返回明确状态',
    };
  }
  if (ageMs > meta.staleMs) {
    return {
      state: 'stale',
      label: '数据陈旧',
      usable: false,
      age_ms: ageMs,
      age_s: round(ageMs / 1000, 1),
      stale_after_s: meta.staleMs / 1000,
      record_id: obs.record_id,
      detail: `最后一条有效观测距今 ${round(ageMs / 1000, 1)}s，超过 ${meta.staleMs / 1000}s 阈值`,
    };
  }
  if (requestId && obs.request_id && obs.request_id !== requestId) {
    return {
      state: 'stale',
      label: '非本次结果',
      usable: false,
      age_ms: ageMs,
      record_id: obs.record_id,
      detail: '该观测属于更早的请求，不能作为本次采集的成功证据',
    };
  }
  return {
    state: 'ok',
    label: '有效',
    usable: true,
    age_ms: ageMs,
    age_s: round(ageMs / 1000, 1),
    record_id: obs.record_id,
    data_origin: obs.data_origin,
    time_quality: obs.time_quality,
  };
}

/** 计算某设备各传感源当前状态，供状态页与上下文层共用 */
export function sensorStatus(deviceId, sources = Object.keys(SOURCE_META)) {
  return sources.map((source) => {
    const obs = latestObservation(deviceId, source);
    const fresh = evaluateFreshness(obs);
    return {
      source,
      label: SOURCE_META[source]?.label || source,
      unit: SOURCE_META[source]?.unit || null,
      last: obs
        ? {
            record_id: obs.record_id,
            captured_at: obs.captured_at,
            value: obs.value,
            status: obs.status,
            data_origin: obs.data_origin,
            time_quality: obs.time_quality,
            delivery: obs.delivery,
          }
        : null,
      freshness: fresh,
      display:
        obs && obs.status === 'ok' && fresh.usable
          ? formatValue(obs)
          : obs
            ? `${fresh.label}（${obs.status === 'ok' ? '最后一次有效 ' + obs.captured_at.slice(11, 19) + 'Z' : '无有效值'}）`
            : '无数据',
    };
  });
}

export function formatValue(obs) {
  if (obs.source === 'temp_hum' && obs.value_json) {
    const { temp_c, humidity } = obs.value_json;
    return `${round(temp_c, 1)}°C / ${round(humidity, 0)}%RH`;
  }
  if (obs.source === 'imu' && obs.value_json) {
    return `倾角 ${round(obs.value_json.tilt_deg, 1)}°`;
  }
  if (obs.source === 'host' && obs.value_json) {
    const j = obs.value_json;
    return `CPU ${round(j.cpu_pct, 1)}% / 内存 ${round(j.mem_pct, 0)}%`;
  }
  if (obs.source === 'vision' && obs.value_json) {
    if (obs.value_json.quality_label_cn) {
      return `${obs.value_json.quality_label_cn} · ${obs.value_json.score}`;
    }
    if (obs.value_json.label && obs.value_json.score !== undefined) {
      return `${obs.value_json.label} · score ${obs.value_json.score}`;
    }
    return obs.value_json.scene_label || '已取帧';
  }
  const unit = obs.unit ? ` ${obs.unit}` : '';
  if (obs.value_json) return `${JSON.stringify(obs.value_json)}${unit}`;
  if (obs.value_num === null || obs.value_num === undefined) return `—${unit}`;
  const v = obs.source === 'light' ? Math.round(obs.value_num) : round(obs.value_num, 1);
  return `${v}${unit}`;
}

export { clamp };
