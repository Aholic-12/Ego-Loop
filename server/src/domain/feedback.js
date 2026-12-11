import { insertFeedback, listFeedback, recentFeedback, getDevice, db } from '../db.js';
import { nowIso } from '../util.js';

/**
 * 反馈通道定义。
 * 课程要求：不少于两类反馈通道，至少一种通过真实设备屏幕/灯光/蜂鸣/振动实现，
 * 且「不使用单一颜色或单一声音传递全部重要状态」。
 * 因此这里每个语义状态都绑定「颜色 + 时间节奏 + 声音/振动」的组合，而不是只换颜色。
 */
export const CHANNELS = {
  screen: { label: '屏幕', device: true, priority: 1 },
  led: { label: 'RGB 灯', device: true, priority: 2 },
  buzzer: { label: '蜂鸣器', device: true, priority: 3 },
  vibration: { label: '振动马达', device: true, priority: 4 },
  speech: { label: '语音播报', device: false, priority: 5 },
};

/**
 * 语义状态 → 多通道反馈配方。
 * pattern 里的 led.effect / buzzer.pattern 是板端可直接执行的枚举值，
 * 板端 feedback.py 与本表一一对应，避免「服务端说一套、板端做一套」。
 */
export const STATE_RECIPES = {
  request_received: {
    label: '请求已受理',
    led: { color: '#38bdf8', effect: 'blink', times: 1, duration_ms: 120 },
    buzzer: { freq_hz: 2200, pattern: 'short', times: 1 },
    screen: '已受理，正在采集',
    suppress_ms: 1500,
  },
  capture_ok: {
    label: '采集完成',
    led: { color: '#22c55e', effect: 'solid', duration_ms: 600 },
    buzzer: { freq_hz: 1800, pattern: 'short', times: 1 },
    screen: '采集完成',
    suppress_ms: 1200,
  },
  need_confirm: {
    label: '需要用户确认',
    led: { color: '#f59e0b', effect: 'breathe', duration_ms: 2000 },
    buzzer: { freq_hz: 1200, pattern: 'double', times: 2 },
    screen: '请确认识别结果',
    suppress_ms: 4000,
  },
  error: {
    label: '执行失败',
    led: { color: '#ef4444', effect: 'fast_blink', times: 6, duration_ms: 2400 },
    buzzer: { freq_hz: 700, pattern: 'long', times: 3 },
    screen: '执行失败，可重试',
    suppress_ms: 5000,
  },
  offline: {
    label: '离线',
    led: { color: '#64748b', effect: 'slow_breathe', duration_ms: 3000 },
    buzzer: { freq_hz: 0, pattern: 'none', times: 0 },
    screen: '网络离线，本地仍可用',
    suppress_ms: 20_000,
  },
  cancelled: {
    label: '已取消',
    led: { color: '#0ea5e9', effect: 'double_blink', times: 2, duration_ms: 400 },
    buzzer: { freq_hz: 900, pattern: 'short', times: 1 },
    screen: '已取消',
    suppress_ms: 2000,
  },
  reminder: {
    label: '主动提醒',
    led: { color: '#a855f7', effect: 'pulse', times: 3, duration_ms: 1800 },
    buzzer: { freq_hz: 1500, pattern: 'triple', times: 3 },
    screen: '提醒：请查看',
    suppress_ms: 60_000, // 重复事件 60s 内不重复打扰（T08）
  },
  stale_warning: {
    label: '数据陈旧提示',
    led: { color: '#eab308', effect: 'blink', times: 3, duration_ms: 900 },
    buzzer: { freq_hz: 1000, pattern: 'double', times: 2 },
    screen: '数据可能已过期',
    suppress_ms: 15_000,
  },
};

/**
 * 发出一次多通道反馈。
 * 返回被抑制的通道，便于测试断言「重复提醒没有持续打扰」。
 */
export function emitState(deviceId, stateKey, { requestId = null, triggerRef = null, message = null, force = false } = {}) {
  const recipe = STATE_RECIPES[stateKey];
  if (!recipe) throw new Error(`未知反馈状态：${stateKey}`);
  if (!getDevice(deviceId)) throw new Error(`未登记设备：${deviceId}`);

  const emitted = [];
  const suppressed = [];

  const push = (channel, payload) => {
    const windowMs = force ? 0 : recipe.suppress_ms ?? 2000;
    if (windowMs > 0) {
      const dup = recentFeedback(deviceId, channel, windowMs).find(
        (f) => f.request_id === requestId && f.pattern === (payload.pattern || recipe.led?.effect || stateKey)
      );
      if (dup) {
        const id = insertFeedback({
          request_id: requestId,
          device_id: deviceId,
          channel,
          pattern: payload.pattern,
          message: payload.message,
          priority: payload.priority ?? CHANNELS[channel]?.priority ?? 5,
          trigger_ref: triggerRef,
          suppressed: true,
          suppress_reason: `duplicate_within_${windowMs}ms`,
        });
        suppressed.push({ id, channel, reason: `duplicate_within_${windowMs}ms` });
        return;
      }
    }
    const id = insertFeedback({
      request_id: requestId,
      device_id: deviceId,
      channel,
      pattern: payload.pattern,
      message: payload.message,
      priority: payload.priority ?? CHANNELS[channel]?.priority ?? 5,
      trigger_ref: triggerRef,
    });
    emitted.push({ id, channel, pattern: payload.pattern, message: payload.message });
  };

  push('screen', { pattern: stateKey, message: message || recipe.screen, priority: 1 });
  if (recipe.led) {
    push('led', {
      pattern: `${recipe.led.effect}/${recipe.led.color}`,
      message: recipe.led.color,
      priority: 2,
    });
  }
  if (recipe.buzzer && recipe.buzzer.pattern !== 'none') {
    push('buzzer', {
      pattern: `${recipe.buzzer.pattern}@${recipe.buzzer.freq_hz}Hz`,
      message: `${recipe.buzzer.pattern} ×${recipe.buzzer.times} @${recipe.buzzer.freq_hz}Hz`,
      priority: 3,
    });
  }

  return {
    state: stateKey,
    label: recipe.label,
    emitted,
    suppressed,
    channels_used: [...new Set(emitted.map((e) => e.channel))],
    suppressed_count: suppressed.length,
  };
}

export function cancelFeedback(requestId) {
  const r = db
    .prepare(`UPDATE feedback SET cancelled_at=? WHERE request_id=? AND cancelled_at IS NULL`)
    .run(nowIso(), requestId);
  return Number(r.changes);
}

export function feedbackFor(requestId) {
  return db.prepare('SELECT * FROM feedback WHERE request_id=? ORDER BY id').all(requestId);
}

export { listFeedback };

/**
 * 反馈配方自检：确保没有「单一颜色/单一声音承载全部状态」的情况。
 * 该函数被 CI 调用，任何新增状态若违反规则会直接让构建失败。
 */
export function auditRecipes() {
  const problems = [];
  const ledColors = new Set();
  const buzzerPatterns = new Set();
  for (const [key, r] of Object.entries(STATE_RECIPES)) {
    if (!r.screen) problems.push(`${key} 缺少屏幕文案`);
    if (!r.led) problems.push(`${key} 缺少灯光通道`);
    if (!r.buzzer) problems.push(`${key} 缺少声音通道`);
    if (r.led) ledColors.add(r.led.color);
    if (r.buzzer) buzzerPatterns.add(`${r.buzzer.pattern}@${r.buzzer.freq_hz}`);
  }
  if (ledColors.size < Object.keys(STATE_RECIPES).length * 0.6) {
    problems.push('灯光颜色区分度不足，多个状态共用同一颜色');
  }
  if (buzzerPatterns.size < Object.keys(STATE_RECIPES).length * 0.6) {
    problems.push('声音节奏区分度不足，多个状态共用同一节奏');
  }
  return { ok: problems.length === 0, problems, states: Object.keys(STATE_RECIPES).length };
}
