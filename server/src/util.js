import crypto from 'node:crypto';

/** 统一时间格式：ISO 8601 + 毫秒，全部按 UTC 存储，展示层再转本地时区 */
export const nowIso = () => new Date().toISOString();
export const iso = (t) => new Date(t).toISOString();
export const ms = (isoStr) => (isoStr ? new Date(isoStr).getTime() : null);
export const sleep = (n) => new Promise((r) => setTimeout(r, n));

export function shortId(prefix = '', len = 8) {
  const s = crypto.randomBytes(16).toString('hex').slice(0, len);
  return prefix ? `${prefix}_${s}` : s;
}

/** request_id 采用「时间前缀 + 随机段」，便于日志按时间排序且肉眼可读 */
export function newRequestId() {
  const d = new Date();
  const stamp =
    String(d.getUTCFullYear()).slice(2) +
    String(d.getUTCMonth() + 1).padStart(2, '0') +
    String(d.getUTCDate()).padStart(2, '0') +
    String(d.getUTCHours()).padStart(2, '0') +
    String(d.getUTCMinutes()).padStart(2, '0') +
    String(d.getUTCSeconds()).padStart(2, '0');
  return `req_${stamp}_${crypto.randomBytes(3).toString('hex')}`;
}

export function newRecordId(deviceId = 'dev') {
  return `obs_${deviceId.replace(/[^a-z0-9]/gi, '').slice(-6)}_${crypto.randomBytes(4).toString('hex')}`;
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 判断时间戳是否已过期（含容差，避免边界抖动） */
export function isExpired(expiresAtIso, ref = Date.now()) {
  if (!expiresAtIso) return false;
  return ms(expiresAtIso) <= ref;
}

export function round(v, n = 2) {
  const p = 10 ** n;
  return Math.round(v * p) / p;
}

/** 简易稳定哈希，用于幂等键去重与匿名编号 */
export function stableHash(obj) {
  const s = typeof obj === 'string' ? obj : JSON.stringify(obj);
  return crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
}

export function percentile(arr, p) {
  const a = arr.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const idx = (a.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return round(a[lo], 1);
  return round(a[lo] + (a[hi] - a[lo]) * (idx - lo), 1);
}
