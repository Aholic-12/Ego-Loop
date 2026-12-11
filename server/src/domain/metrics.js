import { db } from '../db.js';
import { nowIso, ms, percentile, round } from '../util.js';

/**
 * 指标计算口径（写进《合并测试报告》第 3 节，必须与代码一致）：
 *  - 任务成功率 = completed / (completed + failed + expired)  —— 用户主动取消不计入分母
 *  - 端到端时延   = commands.completed_at - commands.issued_at —— 不含 Web 渲染时间
 *  - 澄清率       = nlu_logs.decision='clarify' / 全部 NLU 请求
 *  - 打扰抑制率   = feedback.suppressed=1 / 全部反馈动作
 */
export function metrics({ since = null, until = null } = {}) {
  const w = [];
  const args = [];
  if (since) {
    w.push('issued_at >= ?');
    args.push(since);
  }
  if (until) {
    w.push('issued_at <= ?');
    args.push(until);
  }
  const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
  const cmds = db.prepare(`SELECT * FROM commands ${where}`).all(...args);

  const byState = cmds.reduce((acc, c) => {
    acc[c.state] = (acc[c.state] || 0) + 1;
    return acc;
  }, {});
  const counted = cmds.filter((c) => ['completed', 'failed', 'expired'].includes(c.state));
  const successRate = counted.length ? round((byState.completed || 0) / counted.length, 3) : null;
  const latencies = cmds
    .filter((c) => c.state === 'completed' && c.completed_at)
    .map((c) => ms(c.completed_at) - ms(c.issued_at));

  const nluWhere = since ? `WHERE at >= ?` : '';
  const nluRows = db.prepare(`SELECT decision, COUNT(*) n FROM nlu_logs ${nluWhere} GROUP BY decision`).all(
    ...(since ? [since] : [])
  );
  const nluTotal = nluRows.reduce((s, r) => s + r.n, 0);
  const nluByDecision = Object.fromEntries(nluRows.map((r) => [r.decision, r.n]));

  const fbRows = db
    .prepare(
      `SELECT channel, suppressed, COUNT(*) n FROM feedback ${since ? 'WHERE at >= ?' : ''} GROUP BY channel, suppressed`
    )
    .all(...(since ? [since] : []));
  const fbTotal = fbRows.reduce((s, r) => s + r.n, 0);
  const fbSuppressed = fbRows.filter((r) => r.suppressed).reduce((s, r) => s + r.n, 0);
  const fbByChannel = {};
  for (const r of fbRows) {
    if (r.suppressed) continue;
    fbByChannel[r.channel] = (fbByChannel[r.channel] || 0) + r.n;
  }

  const visRows = db
    .prepare(`SELECT band, status, COUNT(*) n, AVG(latency_ms) avg FROM vision_logs ${since ? 'WHERE at >= ?' : ''} GROUP BY band, status`)
    .all(...(since ? [since] : []));
  const visTotal = visRows.reduce((s, r) => s + r.n, 0);

  return {
    window: { since, until, generated_at: nowIso() },
    commands: {
      total: cmds.length,
      by_state: byState,
      counted_for_success: counted.length,
      success_rate: successRate,
      latency_ms: {
        p50: percentile(latencies, 0.5),
        p95: percentile(latencies, 0.95),
        max: latencies.length ? Math.max(...latencies) : null,
        n: latencies.length,
      },
      suppressed_late: cmds.filter((c) => c.result && JSON.parse(c.result)?.late).length,
    },
    nlu: {
      total: nluTotal,
      by_decision: nluByDecision,
      clarify_rate: nluTotal ? round((nluByDecision.clarify || 0) / nluTotal, 3) : null,
      refuse_rate: nluTotal ? round((nluByDecision.refuse || 0) / nluTotal, 3) : null,
    },
    feedback: {
      total: fbTotal,
      suppressed: fbSuppressed,
      suppression_rate: fbTotal ? round(fbSuppressed / fbTotal, 3) : null,
      by_channel: fbByChannel,
      channel_count: Object.keys(fbByChannel).length,
    },
    vision: {
      total: visTotal,
      by_band: visRows.reduce((acc, r) => {
        acc[r.band] = (acc[r.band] || 0) + r.n;
        return acc;
      }, {}),
      avg_latency_ms: visRows.length
        ? round(visRows.reduce((s, r) => s + (r.avg || 0) * r.n, 0) / visTotal, 1)
        : null,
    },
    observations: db.prepare('SELECT COUNT(*) n FROM observations').get().n,
    backfill: db.prepare(`SELECT COUNT(*) n FROM observations WHERE delivery='backfill'`).get().n,
    origins: Object.fromEntries(
      db.prepare('SELECT data_origin, COUNT(*) n FROM observations GROUP BY data_origin').all().map((r) => [r.data_origin, r.n])
    ),
  };
}

/** 命令时延分布，用于报告中的响应时间表 */
export function latencyTable({ limit = 200 } = {}) {
  return db
    .prepare(
      `SELECT request_id, action, state, issued_at, completed_at, expires_at,
              (julianday(completed_at)-julianday(issued_at))*86400000 AS e2e_ms
       FROM commands ORDER BY issued_at DESC LIMIT ?`
    )
    .all(limit);
}
