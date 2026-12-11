import {
  insertCommand,
  getCommand,
  updateCommand,
  addCommandEvent,
  listCommands,
  nextQueuedCommand,
  findByIdempotencyKey,
  getDevice,
  db,
} from '../db.js';
import { nowIso, newRequestId, isExpired, ms, stableHash } from '../util.js';

/**
 * 命令白名单 + 参数约束（第 4 周「越界请求拒绝」、第 15 周「过期/取消命令不执行」）
 * 任何不在表内的动作直接拒绝，不做「猜测意图」的兜底 —— 这是 T04 的硬性要求。
 */
export const ACTIONS = {
  capture_snapshot: {
    label: '按需环境快照',
    ttlMs: 30_000,
    params: { resolution: ['qvga', 'vga'], flash: [true, false] },
    defaults: { resolution: 'vga', flash: false },
  },
  read_sensors: {
    label: '立即上报传感器',
    ttlMs: 15_000,
    params: { sources: 'array' },
    defaults: { sources: ['light', 'temp_hum', 'imu'] },
  },
  set_led: {
    label: '灯光反馈',
    ttlMs: 10_000,
    params: { color: 'hex', brightness: [0, 100], duration_ms: [0, 10_000] },
    defaults: { color: '#22d3ee', brightness: 60, duration_ms: 1500 },
  },
  beep: {
    label: '蜂鸣提示',
    ttlMs: 10_000,
    params: { freq_hz: [200, 4000], duration_ms: [0, 2000] },
    defaults: { freq_hz: 1800, duration_ms: 200 },
  },
  stop_all: {
    label: '停止全部反馈',
    ttlMs: 5_000,
    params: {},
    defaults: {},
  },
};

export class CommandError extends Error {
  constructor(code, message, status = 400, extra = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

function validateParams(action, params = {}) {
  const spec = ACTIONS[action];
  const out = { ...spec.defaults };
  for (const [k, v] of Object.entries(params || {})) {
    const rule = spec.params[k];
    if (rule === undefined) {
      throw new CommandError('bad_param', `动作 ${action} 不接受参数 ${k}`, 400, { field: k });
    }
    if (rule === 'hex') {
      if (!/^#[0-9a-fA-F]{6}$/.test(String(v))) {
        throw new CommandError('bad_param', 'color 需为 #RRGGBB 形式', 400, { field: k });
      }
      out[k] = v;
    } else if (rule === 'array') {
      if (!Array.isArray(v)) throw new CommandError('bad_param', `${k} 需为数组`, 400, { field: k });
      out[k] = v;
    } else if (Array.isArray(rule) && rule.every((x) => typeof x === 'number')) {
      // 数值区间：限幅而不报错，执行机构必须可限幅
      const num = Number(v);
      if (!Number.isFinite(num)) throw new CommandError('bad_param', `${k} 需为数值`, 400, { field: k });
      out[k] = Math.min(rule[1], Math.max(rule[0], num));
    } else if (Array.isArray(rule)) {
      // 枚举
      if (!rule.includes(v)) {
        throw new CommandError('bad_param', `${k} 取值需为 ${rule.join(' / ')}`, 400, { field: k });
      }
      out[k] = v;
    } else {
      throw new CommandError('bad_param', `参数 ${k} 的规则定义无效`, 500);
    }
  }
  return out;
}

/**
 * 创建命令。
 * 去重分两层：
 *  1) idempotency_key：调用方显式提供，跨请求严格去重（第 11 周重复命令）
 *  2) 短窗口同动作去重：防重复点击（第 2 周双击测试），默认 1500ms
 */
export function createCommand({
  deviceId,
  action,
  params = {},
  actor = 'web',
  idempotencyKey = null,
  ttlMs = null,
  dedupeWindowMs = 1500,
  suppressLate = true,
  origin = 'web',
}) {
  if (!ACTIONS[action]) {
    throw new CommandError('tool_not_allowed', `动作 ${action} 不在白名单内`, 400, {
      allowed: Object.keys(ACTIONS),
    });
  }
  const device = getDevice(deviceId);
  if (!device) throw new CommandError('unknown_device', `未登记设备：${deviceId}`, 404);

  if (idempotencyKey) {
    const existing = findByIdempotencyKey(idempotencyKey);
    if (existing) {
      return { command: existing, deduped: true, dedupe_reason: 'idempotency_key' };
    }
  }

  const safeParams = validateParams(action, params);

  if (dedupeWindowMs > 0) {
    const since = new Date(Date.now() - dedupeWindowMs).toISOString();
    const dup = db
      .prepare(
        `SELECT request_id FROM commands
         WHERE device_id=? AND action=? AND issued_at>=?
           AND state IN ('queued','accepted','device_received','running')
         ORDER BY issued_at DESC LIMIT 1`
      )
      .get(deviceId, action, since);
    if (dup) {
      return {
        command: getCommand(dup.request_id),
        deduped: true,
        dedupe_reason: 'short_window_duplicate',
      };
    }
  }

  const requestId = newRequestId();
  const ttl = ttlMs ?? ACTIONS[action].ttlMs;
  insertCommand({
    request_id: requestId,
    device_id: deviceId,
    action,
    params: safeParams,
    issued_at: nowIso(),
    expires_at: new Date(Date.now() + ttl).toISOString(),
    state: 'queued',
    idempotency_key: idempotencyKey || (origin === 'nlu' ? null : null),
    actor,
    suppress_late: suppressLate,
  });
  return { command: getCommand(requestId), deduped: false };
}

const TERMINAL = ['completed', 'failed', 'expired', 'cancelled'];

export function markAccepted(requestId) {
  const c = getCommand(requestId);
  if (!c) throw new CommandError('not_found', '命令不存在', 404);
  if (TERMINAL.includes(c.state)) {
    throw new CommandError('closed', `命令已处于终态 ${c.state}`, 409, { state: c.state });
  }
  if (isExpired(c.expires_at)) {
    updateCommand(requestId, { state: 'expired', closed_at: nowIso(), error_code: 'expired_before_accept' }, '超时未受理');
    throw new CommandError('expired', '命令已过期，不再执行', 409, { state: 'expired' });
  }
  if (c.state !== 'queued') return c; // 幂等：重复受理不报错
  return updateCommand(requestId, { state: 'accepted', accepted_at: nowIso() }, '服务端受理');
}

export function markDeviceReceived(requestId, { deviceId } = {}) {
  const c = getCommand(requestId);
  if (!c) throw new CommandError('not_found', '命令不存在', 404);
  if (deviceId && c.device_id !== deviceId) {
    throw new CommandError('wrong_device', '命令不属于该设备', 403);
  }
  if (TERMINAL.includes(c.state)) {
    return { command: c, ignored: true, reason: `已处于终态 ${c.state}` };
  }
  if (isExpired(c.expires_at)) {
    const cmd = updateCommand(
      requestId,
      { state: 'expired', closed_at: nowIso(), error_code: 'expired_before_device' },
      '设备取到命令时已过期，不执行'
    );
    return { command: cmd, ignored: true, reason: 'expired' };
  }
  return {
    command: updateCommand(requestId, { state: 'device_received', device_received_at: nowIso() }, '设备已取到命令'),
    ignored: false,
  };
}

/**
 * 完成命令。
 * 关键：取消/过期之后到达的结果一律「记录但抑制」——
 * 不改变状态、不触发播报（T05 取消与迟到结果）。
 */
export function completeCommand(requestId, result = {}, { deviceId } = {}) {
  const c = getCommand(requestId);
  if (!c) throw new CommandError('not_found', '命令不存在', 404);
  if (deviceId && c.device_id !== deviceId) throw new CommandError('wrong_device', '命令不属于该设备', 403);

  if (TERMINAL.includes(c.state)) {
    const late = {
      ...result,
      late: true,
      late_received_at: nowIso(),
      suppressed_by_state: c.state,
    };
    updateCommand(requestId, { result: late }, `迟到结果已记录并抑制（原状态 ${c.state}）`);
    return {
      command: getCommand(requestId),
      suppressed: true,
      reason: `命令已${c.state === 'cancelled' ? '取消' : c.state === 'expired' ? '过期' : '结束'}，结果不再生效`,
    };
  }
  if (isExpired(c.expires_at)) {
    updateCommand(
      requestId,
      { state: 'expired', closed_at: nowIso(), result: { ...result, late: true }, error_code: 'expired_before_complete' },
      '完成时已超过有效期'
    );
    return { command: getCommand(requestId), suppressed: true, reason: '命令已过期，结果标记为迟到' };
  }
  const cmd = updateCommand(
    requestId,
    { state: 'completed', completed_at: nowIso(), closed_at: nowIso(), result },
    '设备回执完成'
  );
  return { command: cmd, suppressed: false };
}

export function failCommand(requestId, { code = 'device_error', message = '设备执行失败', deviceId } = {}) {
  const c = getCommand(requestId);
  if (!c) throw new CommandError('not_found', '命令不存在', 404);
  if (deviceId && c.device_id !== deviceId) throw new CommandError('wrong_device', '命令不属于该设备', 403);
  if (TERMINAL.includes(c.state)) {
    return { command: c, suppressed: true, reason: `已处于终态 ${c.state}` };
  }
  return {
    command: updateCommand(
      requestId,
      { state: 'failed', closed_at: nowIso(), error_code: code, error_msg: message },
      '设备回执失败'
    ),
    suppressed: false,
  };
}

export function cancelCommand(requestId, { reason = '用户取消' } = {}) {
  const c = getCommand(requestId);
  if (!c) throw new CommandError('not_found', '命令不存在', 404);
  if (c.state === 'cancelled') return { command: c, already: true };
  if (['completed', 'failed'].includes(c.state)) {
    throw new CommandError('already_closed', `命令已${c.state === 'completed' ? '完成' : '失败'}，无法取消`, 409, {
      state: c.state,
    });
  }
  addCommandEvent(requestId, 'cancel_requested', reason);
  return {
    command: updateCommand(
      requestId,
      { state: 'cancelled', closed_at: nowIso(), error_code: 'user_cancelled', error_msg: reason },
      reason
    ),
    already: false,
  };
}

/** 后台扫描：把超期仍未执行的命令置为 expired，并写入事件流 */
export function sweepExpired() {
  const rows = db
    .prepare(`SELECT request_id, expires_at FROM commands WHERE state IN ('queued','accepted','device_received')`)
    .all();
  const expired = [];
  for (const r of rows) {
    if (isExpired(r.expires_at)) {
      updateCommand(r.request_id, { state: 'expired', closed_at: nowIso(), error_code: 'ttl_exceeded' }, '超过有效期自动关闭');
      expired.push(r.request_id);
    }
  }
  return expired;
}

/** 设备侧取命令：先清扫过期，再取最早一条 queued */
export function pullNextCommand(deviceId) {
  sweepExpired();
  const c = nextQueuedCommand(deviceId);
  if (!c) return null;
  const r = markDeviceReceived(c.request_id, { deviceId });
  return r.command;
}

export { listCommands, getCommand };

/** 供测试断言使用：命令状态时间线 */
export function commandTimeline(requestId) {
  const c = getCommand(requestId);
  if (!c) return null;
  const t0 = ms(c.issued_at);
  return {
    request_id: requestId,
    state: c.state,
    total_ms: ms(c.closed_at || nowIso()) - t0,
    events: c.events.map((e) => ({ state: e.state, at: e.at, t_ms: ms(e.at) - t0, note: e.note })),
  };
}

export { stableHash };
