#!/usr/bin/env node
/**
 * Ego Link 设备代理（ESP32-S3 行为等价仿真器）
 *
 * 为什么需要它：
 *   课程要求「板端 + VPS + Web 同一仓库」，但板子不在手边时，联调和测试不能靠人肉点按钮。
 *   本文件与 board/main.py 共用同一套状态机（采集 → 上行 → 取命令 → 执行 → 回执 → 本地反馈），
 *   因此 Web 端、服务端、测试脚本可以在无硬件条件下跑通全链路；
 *   一旦硬件到位，把 board/main.py 刷进板子、把 baseUrl 指向同一台 VPS，页面不用改。
 *
 * 诚实标注：本仿真器上报的观测 data_origin 一律为 synthetic，绝不伪装成实采数据。
 *
 * 用法：
 *   node board-sim/device-agent.mjs --url http://localhost:8787 --device egolink-dev-01 --interval 5000
 *   node board-sim/device-agent.mjs --offline-at 20 --online-at 35   # 第 20s 断网、第 35s 恢复
 */
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
const arg = (name, def = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] ?? true : def;
};
const flag = (name) => argv.includes(`--${name}`);

export class DeviceAgent {
  constructor({
    baseUrl = 'http://localhost:8787',
    deviceId = 'egolink-dev-01',
    intervalMs = 5000,
    origin = 'synthetic',
    log = console.log,
    maxQueue = 200,
    autoFlushOnReconnect = true,
  } = {}) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.deviceId = deviceId;
    this.intervalMs = intervalMs;
    this.origin = origin;
    this.log = log;
    this.maxQueue = maxQueue;
    this.autoFlushOnReconnect = autoFlushOnReconnect;
    this.online = true;
    this.queue = [];              // 离线队列：保留原始采集时间
    this.dropped = 0;             // 队列满时丢弃的条数（必须如实上报，不能静默丢数据）
    this.seq = 0;
    this.timer = null;
    this.pollTimer = null;
    this.clockSynced = true;
    this.stats = { uplink: 0, backfill: 0, commands: 0, failed: 0, queued: 0, dropped: 0 };
    this.state = { light: 320, temp: 23.4, hum: 51, tilt: 2 };
  }

  /** 入队（带容量上限，超出时丢最旧并计数） */
  enqueue(batch) {
    this.queue.push(...batch);
    while (this.queue.length > this.maxQueue) {
      this.queue.shift();
      this.dropped += 1;
      this.stats.dropped = this.dropped;
    }
    this.stats.queued = this.queue.length;
  }

  /**
   * 设备侧本地快照 + 本地轻量分类（断网可用路径，T09）。
   * 与云端推理的区别写进 run_location，绝不把本地结果冒充云端大模型结果。
   */
  async localSnapshot() {
    const t0 = Date.now();
    const s = this.state;
    const tilt = s.tilt;
    const label = tilt > 45 ? '设备移动中' : '静止';
    const score = Number((0.72 + Math.random() * 0.18).toFixed(3));
    const obs = {
      record_id: `obs_local_${this.deviceId.slice(-6)}_${randomUUID().slice(0, 8)}`,
      device_id: this.deviceId,
      source: 'vision',
      status: 'ok',
      captured_at: new Date().toISOString(),
      time_quality: this.clockSynced ? 'synced' : 'unsynced',
      value_json: { label, score, score_type: 'local_threshold', run_location: 'device' },
      data_origin: this.origin,
      delivery: 'realtime',
      note: '设备侧本地推理（断网可用路径）',
    };
    this.enqueue([obs]);
    return { ...obs.value_json, observation_id: obs.record_id, run_location: 'device', latency_ms: Date.now() - t0 };
  }

  /* ------------------------------ 网络层 ------------------------------ */
  async api(path, body, method = body ? 'POST' : 'GET') {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    if (!res.ok) {
      const err = new Error(json.message || `HTTP ${res.status}`);
      err.code = json.error;
      err.status = res.status;
      throw err;
    }
    return json;
  }

  /* --------------------------- 传感器采样 ---------------------------- */
  sample() {
    const s = this.state;
    // 用带惯性的随机游走，让曲线看起来像真实传感器而不是纯随机噪声
    s.light = Math.max(5, Math.min(2000, s.light + (Math.random() - 0.48) * 90));
    s.temp = Math.max(15, Math.min(32, s.temp + (Math.random() - 0.5) * 0.4));
    s.hum = Math.max(25, Math.min(85, s.hum + (Math.random() - 0.5) * 1.6));
    s.tilt = Math.max(0, Math.min(90, s.tilt + (Math.random() - 0.5) * 6));
    const now = new Date(Date.now() + (this.clockSynced ? 0 : 0)).toISOString();
    return [
      {
        record_id: `obs_${this.deviceId.slice(-6)}_${randomUUID().slice(0, 8)}`,
        device_id: this.deviceId,
        source: 'light',
        status: 'ok',
        captured_at: now,
        time_quality: this.clockSynced ? 'synced' : 'unsynced',
        unit: 'lux',
        value_num: Math.round(s.light),
        data_origin: this.origin,
        seq: ++this.seq,
      },
      {
        record_id: `obs_${this.deviceId.slice(-6)}_${randomUUID().slice(0, 8)}`,
        device_id: this.deviceId,
        source: 'temp_hum',
        status: 'ok',
        captured_at: now,
        time_quality: this.clockSynced ? 'synced' : 'unsynced',
        unit: '°C / %RH',
        value_json: { temp_c: Number(s.temp.toFixed(2)), humidity: Number(s.hum.toFixed(1)) },
        data_origin: this.origin,
        seq: ++this.seq,
      },
      {
        record_id: `obs_${this.deviceId.slice(-6)}_${randomUUID().slice(0, 8)}`,
        device_id: this.deviceId,
        source: 'imu',
        status: 'ok',
        captured_at: now,
        time_quality: this.clockSynced ? 'synced' : 'unsynced',
        unit: 'g',
        value_json: { tilt_deg: Number(s.tilt.toFixed(1)), accel_g: 1.0 },
        data_origin: this.origin,
        seq: ++this.seq,
      },
    ];
  }

  /* ------------------------------ 上行 ------------------------------ */
  async uplink(batch, { backfill = false } = {}) {
    const payload = {
      device_id: this.deviceId,
      rssi: this.online ? -55 - Math.round(Math.random() * 12) : null,
      observations: batch.map((o) => ({ ...o, delivery: backfill ? 'backfill' : 'realtime' })),
    };
    try {
      const r = await this.api('/api/ingest', payload);
      this.stats.uplink += r.accepted || 0;
      if (backfill) this.stats.backfill += r.accepted || 0;
      return r;
    } catch (e) {
      // 上行失败 = 断网，转本地队列，保留原始 captured_at
      this.enqueue(batch);
      this.online = false;
      throw e;
    }
  }

  async flushQueue() {
    if (!this.queue.length) return { flushed: 0 };
    const batch = this.queue.splice(0, this.queue.length);
    const r = await this.uplink(batch, { backfill: true });
    this.stats.queued = this.queue.length;
    this.log(`[补传] ${r.accepted} 条，剩余队列 ${this.queue.length}`);
    return { flushed: r.accepted, rejected: r.rejected };
  }

  /* ---------------------------- 命令处理 ---------------------------- */
  async pollOnce() {
    const { command } = await this.api(`/api/device/${this.deviceId}/next-command`);
    if (!command) return null;
    this.stats.commands += 1;
    await this.execute(command);
    return command;
  }

  /** 把当前排队中的命令一次执行完（测试与联调时用，避免残留命令干扰断言） */
  async pollAll(max = 20) {
    const done = [];
    for (let i = 0; i < max; i++) {
      const c = await this.pollOnce();
      if (!c) break;
      done.push(c.request_id);
    }
    return done;
  }

  async execute(cmd) {
    const started = Date.now();
    const ttlLeft = new Date(cmd.expires_at).getTime() - Date.now();
    if (ttlLeft <= 0) {
      // 板端也要做过期判断：过期命令不执行，避免「迟到动作」
      await this.api(`/api/device/${this.deviceId}/ack`, {
        request_id: cmd.request_id,
        state: 'failed',
        error: { code: 'expired_at_device', message: '命令在设备侧已过期，未执行' },
      });
      this.log(`[命令] ${cmd.request_id} 已过期，未执行`);
      return;
    }

    try {
      let result;
      switch (cmd.action) {
        case 'capture_snapshot': {
          // 设备把「拍一张」转成一次真实的取帧请求（仿真器里由服务端生成合成帧）
          const cap = await this.api('/api/vision/capture', {
            device_id: this.deviceId,
            resolution: cmd.params?.resolution || 'vga',
          });
          result = {
            observation_id: cap.observation.record_id,
            image_ref: cap.frame.url,
            capture_ms: Date.now() - started,
          };
          break;
        }
        case 'read_sensors': {
          const batch = this.sample().filter(
            (o) => !cmd.params?.sources || cmd.params.sources.includes(o.source)
          );
          await this.uplink(batch);
          result = { observations: batch.map((b) => b.record_id) };
          break;
        }
        case 'set_led':
          result = { led: cmd.params, applied: true };
          break;
        case 'beep':
          result = { buzzer: cmd.params, applied: true };
          break;
        case 'stop_all':
          result = { stopped: true };
          break;
        default:
          throw Object.assign(new Error('unsupported_action'), { code: 'unsupported_action' });
      }
      const ack = await this.api(`/api/device/${this.deviceId}/ack`, {
        request_id: cmd.request_id,
        state: 'completed',
        result,
      });
      this.log(
        `[命令] ${cmd.action} ${cmd.request_id} 完成 ${Date.now() - started}ms${ack.suppressed ? ' (结果被抑制：命令已取消/过期)' : ''}`
      );
    } catch (e) {
      this.stats.failed += 1;
      try {
        await this.api(`/api/device/${this.deviceId}/ack`, {
          request_id: cmd.request_id,
          state: 'failed',
          error: { code: e.code || 'device_error', message: e.message },
        });
      } catch {}
      this.log(`[命令] ${cmd.request_id} 失败：${e.message}`);
    }
  }

  /* ------------------------------ 生命周期 ------------------------------ */
  async start() {
    this.log(`设备 ${this.deviceId} 上线 → ${this.baseUrl}`);
    await this.tick();
    this.timer = setInterval(() => this.tick(), this.intervalMs);
    this.pollTimer = setInterval(() => {
      if (!this.online) return;
      this.pollOnce().catch(() => {});
    }, 800);
    return this;
  }

  async tick() {
    if (!this.online) return;
    try {
      await this.uplink(this.sample());
      if (this.queue.length) await this.flushQueue();
    } catch (e) {
      this.log(`[上行] 失败：${e.message}，已入本地队列（${this.queue.length} 条）`);
    }
  }

  setOnline(v) {
    this.online = v;
    this.log(v ? '[网络] 恢复' : '[网络] 断开，进入本地缓存模式');
    if (v && this.autoFlushOnReconnect) this.flushQueue().catch(() => {});
  }

  async stop() {
    clearInterval(this.timer);
    clearInterval(this.pollTimer);
    if (this.queue.length) {
      try {
        await this.flushQueue();
      } catch {}
    }
  }
}

/* -------------------------------- CLI -------------------------------- */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const agent = new DeviceAgent({
    baseUrl: arg('url', 'http://localhost:8787'),
    deviceId: arg('device', 'egolink-dev-01'),
    intervalMs: Number(arg('interval', 5000)),
  });
  await agent.start();

  const offAt = Number(arg('offline-at', 0));
  const onAt = Number(arg('online-at', 0));
  if (offAt) setTimeout(() => agent.setOnline(false), offAt * 1000);
  if (onAt) setTimeout(() => agent.setOnline(true), onAt * 1000);

  if (flag('once')) {
    await new Promise((r) => setTimeout(r, Number(arg('duration', 12)) * 1000));
    await agent.stop();
    process.exit(0);
  }

  process.on('SIGINT', async () => {
    await agent.stop();
    console.log('\n[统计]', agent.stats);
    process.exit(0);
  });
}
