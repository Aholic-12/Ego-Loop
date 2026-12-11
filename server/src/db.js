import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { nowIso } from './util.js';

const DATA_DIR = process.env.EGOLINK_DATA_DIR || path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = process.env.EGOLINK_DB || path.join(DATA_DIR, 'egolink.db');

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

/**
 * 数据库结构说明（对应《接口与状态说明》第 2 节）
 * 所有表都保留 created_at，便于《合并测试报告》按时间窗口切片计算指标。
 */
db.exec(`
CREATE TABLE IF NOT EXISTS devices (
  device_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  model TEXT NOT NULL,
  fw_version TEXT NOT NULL,
  caps TEXT NOT NULL DEFAULT '[]',
  last_seen_at TEXT,
  online INTEGER NOT NULL DEFAULT 0,
  rssi INTEGER,
  clock_quality TEXT NOT NULL DEFAULT 'unsynced',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS observations (
  record_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  source TEXT NOT NULL,             -- 传感源：light / temp_hum / imu / button / vision / system
  captured_at TEXT NOT NULL,        -- 采集时刻（设备本地）
  time_quality TEXT NOT NULL,       -- synced / unsynced / estimated
  received_at TEXT NOT NULL,        -- 服务端接收时刻
  unit TEXT,
  status TEXT NOT NULL,             -- ok / failed / unknown
  value_num REAL,
  value_json TEXT,
  data_origin TEXT NOT NULL,        -- live / replay / synthetic  ← 课程强制标注
  delivery TEXT NOT NULL,           -- realtime / backfill
  batch_id TEXT,
  seq INTEGER,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_obs_device_time ON observations(device_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_obs_origin ON observations(data_origin);

CREATE TABLE IF NOT EXISTS commands (
  request_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  action TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  state TEXT NOT NULL,              -- queued/accepted/device_received/running/completed/failed/expired/cancelled
  accepted_at TEXT,
  device_received_at TEXT,
  completed_at TEXT,
  closed_at TEXT,
  idempotency_key TEXT,
  result TEXT,
  error_code TEXT,
  error_msg TEXT,
  actor TEXT NOT NULL DEFAULT 'web',
  suppress_late INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cmd_device_state ON commands(device_id, state);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cmd_idem ON commands(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS command_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  state TEXT NOT NULL,
  at TEXT NOT NULL,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_cmdevt ON command_events(request_id, at);

CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT,
  device_id TEXT NOT NULL,
  channel TEXT NOT NULL,            -- screen / led / buzzer / vibration / speech
  pattern TEXT,
  message TEXT,
  priority INTEGER NOT NULL DEFAULT 5,
  trigger_ref TEXT,
  at TEXT NOT NULL,
  suppressed INTEGER NOT NULL DEFAULT 0,
  suppress_reason TEXT,
  cancelable INTEGER NOT NULL DEFAULT 1,
  cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_fb_device ON feedback(device_id, at DESC);

CREATE TABLE IF NOT EXISTS nlu_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  text TEXT NOT NULL,
  intent TEXT,
  confidence REAL,
  slots TEXT,
  decision TEXT NOT NULL,           -- execute / clarify / refuse / degrade
  reply TEXT,
  request_id TEXT,
  mode TEXT NOT NULL DEFAULT 'text'
);

CREATE TABLE IF NOT EXISTS vision_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  observation_id TEXT,
  device_id TEXT NOT NULL,
  model_version TEXT NOT NULL,
  label TEXT,
  score REAL,
  score_type TEXT,
  status TEXT NOT NULL,             -- accepted / clarify / rejected / unknown / failed
  band TEXT,
  latency_ms INTEGER,
  data_origin TEXT NOT NULL,
  image_ref TEXT
);

CREATE TABLE IF NOT EXISTS corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  target_ref TEXT NOT NULL,         -- 被纠正的对象：vision_log id / observation record_id
  kind TEXT NOT NULL,               -- label_wrong / value_wrong / reminder_off / preference_set
  value TEXT,
  note TEXT,
  actor TEXT NOT NULL DEFAULT 'user'
);

CREATE TABLE IF NOT EXISTS preferences (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'default',  -- default / user / rule
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

/* ------------------------------- 设备 ------------------------------- */
export function upsertDevice(d) {
  const existing = db.prepare('SELECT * FROM devices WHERE device_id = ?').get(d.device_id);
  if (!existing) {
    db.prepare(
      `INSERT INTO devices (device_id,name,model,fw_version,caps,last_seen_at,online,rssi,clock_quality,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).run(
      d.device_id,
      d.name || d.device_id,
      d.model || 'ESP32-S3',
      d.fw_version || '0.0.0',
      JSON.stringify(d.caps || []),
      d.last_seen_at || nowIso(),
      d.online ? 1 : 0,
      d.rssi ?? null,
      d.clock_quality || 'unsynced',
      nowIso()
    );
  } else {
    db.prepare(
      `UPDATE devices SET last_seen_at=?, online=?, rssi=?, fw_version=?, clock_quality=?, caps=?
       WHERE device_id=?`
    ).run(
      d.last_seen_at || nowIso(),
      d.online === undefined ? existing.online : d.online ? 1 : 0,
      d.rssi ?? existing.rssi,
      d.fw_version || existing.fw_version,
      d.clock_quality || existing.clock_quality,
      JSON.stringify(d.caps || JSON.parse(existing.caps || '[]')),
      d.device_id
    );
  }
  return getDevice(d.device_id);
}

export function getDevice(deviceId) {
  const r = db.prepare('SELECT * FROM devices WHERE device_id = ?').get(deviceId);
  return r ? { ...r, caps: JSON.parse(r.caps || '[]'), online: !!r.online } : null;
}

export function listDevices() {
  return db
    .prepare('SELECT * FROM devices ORDER BY device_id')
    .all()
    .map((r) => ({ ...r, caps: JSON.parse(r.caps || '[]'), online: !!r.online }));
}

export function touchDevice(deviceId, patch = {}) {
  const d = getDevice(deviceId);
  if (!d) return null;
  db.prepare('UPDATE devices SET last_seen_at=?, online=?, rssi=? WHERE device_id=?').run(
    patch.last_seen_at || nowIso(),
    patch.online === undefined ? (d.online ? 1 : 0) : patch.online ? 1 : 0,
    patch.rssi ?? d.rssi,
    deviceId
  );
  return getDevice(deviceId);
}

/* ------------------------------ 观测 ------------------------------- */
export function insertObservation(o) {
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO observations
     (record_id,device_id,source,captured_at,time_quality,received_at,unit,status,value_num,value_json,
      data_origin,delivery,batch_id,seq,note,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  );
  const r = stmt.run(
    o.record_id,
    o.device_id,
    o.source,
    o.captured_at,
    o.time_quality,
    o.received_at,
    o.unit ?? null,
    o.status,
    o.value_num ?? null,
    o.value_json ? JSON.stringify(o.value_json) : null,
    o.data_origin,
    o.delivery,
    o.batch_id ?? null,
    o.seq ?? null,
    o.note ?? null,
    nowIso()
  );
  return r.changes === 1;
}

const hydrateObs = (r) =>
  r && {
    ...r,
    value_json: r.value_json ? JSON.parse(r.value_json) : null,
    value: r.value_num ?? (r.value_json ? JSON.parse(r.value_json) : null),
  };

export function getObservation(recordId) {
  return hydrateObs(db.prepare('SELECT * FROM observations WHERE record_id = ?').get(recordId));
}

export function listObservations({ limit = 50, source, deviceId, since } = {}) {
  const where = [];
  const args = [];
  if (source) {
    where.push('source = ?');
    args.push(source);
  }
  if (deviceId) {
    where.push('device_id = ?');
    args.push(deviceId);
  }
  if (since) {
    where.push('captured_at >= ?');
    args.push(since);
  }
  const sql = `SELECT * FROM observations ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
               ORDER BY captured_at DESC LIMIT ?`;
  return db.prepare(sql).all(...args, limit).map(hydrateObs);
}

export function latestObservation(deviceId, source) {
  return hydrateObs(
    db
      .prepare(
        `SELECT * FROM observations WHERE device_id=? AND source=? ORDER BY captured_at DESC LIMIT 1`
      )
      .get(deviceId, source)
  );
}

/* ------------------------------ 命令 ------------------------------- */
export function insertCommand(c) {
  db.prepare(
    `INSERT INTO commands (request_id,device_id,action,params,issued_at,expires_at,state,
       idempotency_key,actor,suppress_late,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    c.request_id,
    c.device_id,
    c.action,
    JSON.stringify(c.params || {}),
    c.issued_at,
    c.expires_at,
    c.state,
    c.idempotency_key ?? null,
    c.actor || 'web',
    c.suppress_late === false ? 0 : 1,
    nowIso()
  );
  addCommandEvent(c.request_id, c.state, '命令创建');
}

export function getCommand(requestId) {
  const r = db.prepare('SELECT * FROM commands WHERE request_id = ?').get(requestId);
  if (!r) return null;
  return {
    ...r,
    params: JSON.parse(r.params || '{}'),
    result: r.result ? JSON.parse(r.result) : null,
    suppress_late: !!r.suppress_late,
    events: db
      .prepare('SELECT * FROM command_events WHERE request_id = ? ORDER BY id')
      .all(requestId),
  };
}

export function findByIdempotencyKey(key) {
  if (!key) return null;
  const r = db.prepare('SELECT request_id FROM commands WHERE idempotency_key = ?').get(key);
  return r ? getCommand(r.request_id) : null;
}

export function updateCommand(requestId, patch, note) {
  const c = db.prepare('SELECT * FROM commands WHERE request_id = ?').get(requestId);
  if (!c) return null;
  const fields = [];
  const args = [];
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    fields.push(`${k} = ?`);
    args.push(k === 'result' && v !== null ? JSON.stringify(v) : v);
  }
  if (fields.length) {
    db.prepare(`UPDATE commands SET ${fields.join(', ')} WHERE request_id = ?`).run(
      ...args,
      requestId
    );
  }
  if (patch.state) addCommandEvent(requestId, patch.state, note);
  return getCommand(requestId);
}

export function addCommandEvent(requestId, state, note) {
  db.prepare('INSERT INTO command_events (request_id,state,at,note) VALUES (?,?,?,?)').run(
    requestId,
    state,
    nowIso(),
    note ?? null
  );
}

export function listCommands({ limit = 30, deviceId } = {}) {
  const sql = deviceId
    ? 'SELECT request_id FROM commands WHERE device_id=? ORDER BY issued_at DESC LIMIT ?'
    : 'SELECT request_id FROM commands ORDER BY issued_at DESC LIMIT ?';
  const rows = deviceId
    ? db.prepare(sql).all(deviceId, limit)
    : db.prepare(sql).all(limit);
  return rows.map((r) => getCommand(r.request_id));
}

export function nextQueuedCommand(deviceId) {
  const r = db
    .prepare(
      `SELECT request_id FROM commands WHERE device_id=? AND state='queued' ORDER BY issued_at ASC LIMIT 1`
    )
    .get(deviceId);
  return r ? getCommand(r.request_id) : null;
}

/* ------------------------------ 反馈 ------------------------------- */
export function insertFeedback(f) {
  const r = db
    .prepare(
      `INSERT INTO feedback (request_id,device_id,channel,pattern,message,priority,trigger_ref,at,
        suppressed,suppress_reason,cancelable)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      f.request_id ?? null,
      f.device_id,
      f.channel,
      f.pattern ?? null,
      f.message ?? null,
      f.priority ?? 5,
      f.trigger_ref ?? null,
      f.at || nowIso(),
      f.suppressed ? 1 : 0,
      f.suppress_reason ?? null,
      f.cancelable === false ? 0 : 1
    );
  return Number(r.lastInsertRowid);
}

export function recentFeedback(deviceId, channel, windowMs) {
  const since = new Date(Date.now() - windowMs).toISOString();
  return db
    .prepare(
      `SELECT * FROM feedback WHERE device_id=? AND channel=? AND at>=? AND suppressed=0 ORDER BY at DESC`
    )
    .all(deviceId, channel, since);
}

export function listFeedback({ limit = 40, deviceId } = {}) {
  const sql = deviceId
    ? 'SELECT * FROM feedback WHERE device_id=? ORDER BY id DESC LIMIT ?'
    : 'SELECT * FROM feedback ORDER BY id DESC LIMIT ?';
  return deviceId ? db.prepare(sql).all(deviceId, limit) : db.prepare(sql).all(limit);
}

/* ------------------------- 偏好 / 设置 ---------------------------- */
export function setPref(key, value, source = 'user') {
  db.prepare(
    `INSERT INTO preferences (key,value,source,updated_at) VALUES (?,?,?,?)
     ON CONFLICT(key) DO UPDATE SET value=excluded.value, source=excluded.source, updated_at=excluded.updated_at`
  ).run(key, JSON.stringify(value), source, nowIso());
  return getPref(key);
}

export function getPref(key, fallback = null) {
  const r = db.prepare('SELECT * FROM preferences WHERE key = ?').get(key);
  if (!r) return fallback;
  try {
    return JSON.parse(r.value);
  } catch {
    return r.value;
  }
}

export function allPrefs() {
  return db.prepare('SELECT * FROM preferences ORDER BY key').all().map((r) => {
    let v = r.value;
    try {
      v = JSON.parse(r.value);
    } catch {}
    return { ...r, value: v };
  });
}

export function setSetting(key, value) {
  db.prepare(
    `INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`
  ).run(key, String(value));
}
export function getSetting(key, fallback = null) {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return r ? r.value : fallback;
}

export { DB_PATH, DATA_DIR };
