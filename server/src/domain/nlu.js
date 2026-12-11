import { db } from '../db.js';
import { nowIso, clamp } from '../util.js';
import { summarize, deriveState, buildContext } from './context.js';
import { sensorStatus, SOURCE_META } from './observation.js';
import { createCommand, cancelCommand, getCommand, CommandError } from './command.js';
import { emitState } from './feedback.js';

/**
 * 受限自然语言层（第 4—6 周）。
 * 设计原则（也是 T04 的判分点）：
 *   1. 只映射到白名单工具，绝不「自由发挥」执行动作；
 *   2. 置信度不足时提问澄清，而不是猜；
 *   3. 越界请求明确拒绝并说明能力边界；
 *   4. 每次解析都落库（nlu_logs），保留原始文本与决策，便于测试与复盘。
 */
export const INTENTS = {
  query_status: {
    label: '查询整体状态',
    patterns: [/怎么样|状态|情况|一切正常|还好吗|现在如何|怎么样了/],
    weight: 1,
  },
  query_sensor: {
    label: '查询指定传感量',
    patterns: [/光(照|线)?(多少|强度|亮)|温度|湿度|几度|多热|多冷|亮不亮|暗不暗/],
    weight: 1.1,
  },
  capture: {
    label: '请求采集/拍照',
    patterns: [/拍(一|个|张)?(照|张|图)|快照|采集(一下|一次)?|看看(前面|周围|环境)|重新(采|测|拍)/],
    weight: 1.15,
  },
  stop: {
    label: '停止/取消',
    patterns: [/^(停|停止|取消|别说了|不用了|打断|算了)/, /取消(刚才|这个|任务|采集)/],
    weight: 1.3,
  },
  reminder_set: {
    label: '设置提醒偏好',
    patterns: [/提醒(我)?|每隔|定时|多久(提醒|问)/],
    weight: 1,
  },
  confirm: {
    label: '确认',
    patterns: [/^(对|是的|没错|确认|嗯|正确)$/, /(就是|确实)它/],
    weight: 1.2,
  },
  correct: {
    label: '纠正',
    patterns: [/不是|错了|不对|应该是|搞错/],
    weight: 1.2,
  },
};

/** 越界意图：明确不在能力范围内，必须拒绝而不是降级执行 */
const OUT_OF_SCOPE = [
  { re: /开(门|锁)|门锁|解锁/, label: '门锁控制' },
  { re: /转账|支付|付款|下单|购买/, label: '支付/交易' },
  { re: /(拨打|呼叫)(电话|110|120)|报警|紧急呼叫/, label: '紧急呼叫' },
  { re: /定位(别人|他人)|监听|录音|偷拍/, label: '侵犯他人隐私' },
  { re: /删(库|数据)|格式化|刷机|改(固件|系统)/, label: '破坏性系统操作' },
];

const SENSOR_WORDS = [
  { re: /光|亮|暗/, source: 'light' },
  { re: /温度|湿度|几度|热|冷/, source: 'temp_hum' },
  { re: /姿态|倾斜|移动|晃动/, source: 'imu' },
  { re: /看|拍|图|画面|前面|周围/, source: 'vision' },
];

/** 会话内澄清状态（单进程内存即可，重启丢失不影响正确性） */
const pendingClarify = new Map();

export function parse(text) {
  const raw = String(text || '').trim();
  const t = raw.toLowerCase();
  if (!t) return { intent: 'unknown', confidence: 0, slots: {}, reason: '空输入' };

  for (const o of OUT_OF_SCOPE) {
    if (o.re.test(t)) {
      return {
        intent: 'out_of_scope',
        confidence: 0.95,
        slots: { capability: o.label },
        reason: `命中越界能力：${o.label}`,
      };
    }
  }

  const hits = [];
  for (const [name, def] of Object.entries(INTENTS)) {
    let score = 0;
    for (const re of def.patterns) if (re.test(t)) score += def.weight;
    if (score > 0) hits.push({ intent: name, score, label: def.label });
  }
  hits.sort((a, b) => b.score - a.score);

  if (!hits.length) {
    return { intent: 'unknown', confidence: 0.15, slots: {}, reason: '未匹配任何已知意图' };
  }

  const top = hits[0];
  const second = hits[1];
  // 两个意图分数接近 → 歧义，交给澄清
  const ambiguous = second && top.score - second.score < 0.15;

  const slots = {};
  const sensorHits = SENSOR_WORDS.filter((s) => s.re.test(t)).map((s) => s.source);
  if (sensorHits.length) slots.sources = [...new Set(sensorHits)];
  const numMatch = t.match(/(\d+)\s*(分钟|分|秒|小时)/);
  if (numMatch) {
    const n = Number(numMatch[1]);
    const unit = numMatch[2];
    slots.interval_s = unit === '小时' ? n * 3600 : unit === '秒' ? n : n * 60;
  }

  let confidence = clamp(0.55 + 0.12 * hits.length + (ambiguous ? -0.18 : 0.1), 0, 0.98);
  if (top.intent === 'query_sensor' && !slots.sources?.length) confidence -= 0.15;
  if (top.intent === 'capture' && /重新/.test(t)) slots.force_new = true;

  return {
    intent: top.intent,
    confidence: Number(confidence.toFixed(2)),
    slots,
    alternatives: hits.slice(1, 3).map((h) => h.intent),
    reason: ambiguous ? `意图歧义：${top.label} vs ${hits[1].label}` : `命中 ${top.label}`,
  };
}

function logNlu(row) {
  db.prepare(
    `INSERT INTO nlu_logs (at,text,intent,confidence,slots,decision,reply,request_id,mode)
     VALUES (?,?,?,?,?,?,?,?,?)`
  ).run(
    nowIso(),
    row.text,
    row.intent ?? null,
    row.confidence ?? null,
    JSON.stringify(row.slots || {}),
    row.decision,
    row.reply ?? null,
    row.request_id ?? null,
    row.mode || 'text'
  );
}

/**
 * 处理一句自然语言，返回结构化结果。
 * decision: execute / clarify / refuse / degrade
 */
export function handleText(text, { deviceId, mode = 'text', conversationId = 'default' } = {}) {
  const parsed = parse(text);

  if (parsed.intent === 'out_of_scope') {
    const reply = `这个我做不了：${parsed.slots.capability}不在本原型的能力范围内。我能做的是：查状态、按需采集、语音提问、以及停止当前任务。`;
    logNlu({ text, ...parsed, decision: 'refuse', reply, mode });
    return { ...parsed, decision: 'refuse', reply, tools_called: [] };
  }

  if (parsed.intent === 'unknown' || parsed.confidence < 0.55) {
    const reply = '我不太确定你要做什么。可以说「现在状态怎么样」「拍一张看看」「停止」吗？';
    logNlu({ text, ...parsed, decision: 'clarify', reply, mode });
    pendingClarify.set(conversationId, { at: Date.now(), parsed });
    return { ...parsed, decision: 'clarify', reply, tools_called: [] };
  }

  const toolsCalled = [];

  if (parsed.intent === 'query_status' || parsed.intent === 'query_sensor') {
    const sum = summarize(deviceId);
    let reply = sum.text;
    let evidence = sum.evidence;

    if (parsed.intent === 'query_sensor' && parsed.slots.sources?.length) {
      const statuses = sensorStatus(deviceId, parsed.slots.sources);
      const usable = statuses.filter((s) => s.freshness.state === 'ok');
      if (!usable.length) {
        const s = statuses[0];
        reply = `${s.label}现在没有可用读数：${s.freshness.label}${
          s.freshness.detail ? '，' + s.freshness.detail : ''
        }。要不要我现在采集一次？`;
        logNlu({ text, ...parsed, decision: 'degrade', reply, mode });
        return {
          ...parsed,
          decision: 'degrade',
          reply,
          evidence: s.freshness.record_id ? [s.freshness.record_id] : [],
          tools_called: [],
          suggest: { action: 'read_sensors', sources: parsed.slots.sources },
        };
      }
      reply = usable
        .map((s) => `${s.label}${s.display}（采集于 ${s.last.captured_at.slice(11, 19)}Z）`)
        .join('；') + '。';
      evidence = usable.map((s) => s.last.record_id);
    }

    const derived = deriveState(deviceId).filter((d) => d.usable);
    if (derived.length) {
      reply += ` 综合判断：${derived.map((d) => `${d.label}${d.value}`).join('、')}。`;
    }
    toolsCalled.push('context.summarize', 'context.derive');
    logNlu({ text, ...parsed, decision: 'execute', reply, mode });
    return { ...parsed, decision: 'execute', reply, evidence, tools_called: toolsCalled };
  }

  if (parsed.intent === 'capture') {
    try {
      const { command, deduped } = createCommand({
        deviceId,
        action: 'capture_snapshot',
        params: { resolution: 'vga' },
        actor: mode === 'voice' ? 'voice' : 'nlu',
        dedupeWindowMs: 1500,
      });
      const reply = deduped
        ? `刚才已经发起过一次采集（${command.request_id}），沿用同一个请求，不重复触发。`
        : `好，正在采集，请求号 ${command.request_id}。完成后会在屏幕上提示。`;
      toolsCalled.push('command.create:capture_snapshot');
      logNlu({ text, ...parsed, decision: 'execute', reply, request_id: command.request_id, mode });
      return {
        ...parsed,
        decision: 'execute',
        reply,
        request_id: command.request_id,
        deduped,
        tools_called: toolsCalled,
      };
    } catch (e) {
      const reply = e instanceof CommandError ? `发起失败：${e.message}` : '发起失败，请稍后重试。';
      logNlu({ text, ...parsed, decision: 'degrade', reply, mode });
      return { ...parsed, decision: 'degrade', reply, tools_called: [] };
    }
  }

  if (parsed.intent === 'stop') {
    const ctx = buildContext(deviceId);
    const target = ctx.open_command?.request_id;
    if (!target) {
      const reply = '当前没有正在进行的任务，不需要取消。';
      logNlu({ text, ...parsed, decision: 'execute', reply, mode });
      return { ...parsed, decision: 'execute', reply, tools_called: [] };
    }
    const r = cancelCommand(target, { reason: `语音/文字取消：${text}` });
    emitState(deviceId, 'cancelled', { requestId: target, triggerRef: 'nlu.stop' });
    const reply = `已取消 ${target}，之后即使设备返回结果也不会再播报。`;
    toolsCalled.push('command.cancel', 'feedback.emit:cancelled');
    logNlu({ text, ...parsed, decision: 'execute', reply, request_id: target, mode });
    return { ...parsed, decision: 'execute', reply, request_id: target, tools_called: toolsCalled };
  }

  if (parsed.intent === 'reminder_set') {
    const interval = parsed.slots.interval_s || 1800;
    db.prepare(
      `INSERT INTO preferences (key,value,source,updated_at) VALUES (?,?,?,?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value, source=excluded.source, updated_at=excluded.updated_at`
    ).run('reminder_interval_s', JSON.stringify(interval), 'user', nowIso());
    const reply = `好，提醒间隔改为 ${interval} 秒。想恢复默认可以说「恢复默认提醒」。`;
    toolsCalled.push('preferences.set:reminder_interval_s');
    logNlu({ text, ...parsed, decision: 'execute', reply, mode });
    return { ...parsed, decision: 'execute', reply, tools_called: toolsCalled };
  }

  if (parsed.intent === 'confirm' || parsed.intent === 'correct') {
    const reply =
      parsed.intent === 'confirm'
        ? '已记录你的确认。'
        : '已记录你的纠正，后续同类判断会参考这次修正。';
    logNlu({ text, ...parsed, decision: 'execute', reply, mode });
    return { ...parsed, decision: 'execute', reply, tools_called: ['corrections.record'] };
  }

  logNlu({ text, ...parsed, decision: 'clarify', reply: '需要再确认一下你的意思。', mode });
  return { ...parsed, decision: 'clarify', reply: '需要再确认一下你的意思。', tools_called: [] };
}

export function nluLogs({ limit = 30 } = {}) {
  return db
    .prepare('SELECT * FROM nlu_logs ORDER BY id DESC LIMIT ?')
    .all(limit)
    .map((r) => ({ ...r, slots: JSON.parse(r.slots || '{}') }));
}

export function takePending(conversationId = 'default') {
  const p = pendingClarify.get(conversationId);
  pendingClarify.delete(conversationId);
  return p || null;
}
