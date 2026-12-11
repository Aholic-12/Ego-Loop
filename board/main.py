"""
Ego Link 板端主程序（ESP32-S3 / MicroPython）

职责边界（与服务端严格分工）：
  板端：采样、按键、实体反馈、本地队列、命令执行、过期判断
  服务端：request_id 生命周期、去重、上下文、NLU、视觉大模型

关键设计：
  1. 所有上行观测都带 captured_at + time_quality + data_origin，来源如实标注；
  2. 断网时进本地队列，恢复后以 backfill 补传，原始采集时间不变；
  3. 命令在执行前再判一次过期（服务端可能已取消，但消息还在路上）；
  4. 实体反馈走 feedback.py 的配方表，与服务端 STATE_RECIPES 对齐；
  5. 长按按键 = 人工中断，立即停止一切声光，并取消当前任务。
"""
import time
import json
import machine
import network

import config
from drivers import sensors, button as button_mod, feedback, net

# ── 启动 ───────────────────────────────────────────────────────────────
print("[boot] Ego Link board starting")
i2c = machine.I2C(0, scl=machine.Pin(config.PINS["i2c_scl"]), sda=machine.Pin(config.PINS["i2c_sda"]), freq=400_000)
light = sensors.LightSensor(config.PINS["light_adc"], config.LIGHT_CALIB)
dht = sensors.TempHumSensor(config.PINS["dht_data"])
imu = sensors.ImuSensor(i2c)
btn = button_mod.Button(config.PINS["button"], long_press_ms=config.SAFETY["long_press_ms"])
led = feedback.RgbLed(config.PINS["led"], max_brightness=config.SAFETY["led_brightness_max"])
buzzer = feedback.Buzzer(config.PINS["buzzer"], config.SAFETY)
vib = feedback.Vibration(config.PINS["vibration"])

client = net.HttpClient(config.SERVER["base_url"], timeout=config.SERVER["http_timeout_s"])
queue = net.OfflineQueue(max_items=config.SAFETY["queue_max_items"])

DEVICE_ID = config.SERVER["device_id"]
clock_synced = False


def sync_clock():
    """用服务端时间粗对齐 RTC；失败则标记 unsynced，绝不假装时间准确。"""
    global clock_synced
    try:
        r = client.get("/api/health")
        if r and r.get("now"):
            # "2026-12-11T03:05:14.076Z" → 只取到秒做偏移估计
            iso = r["now"]
            hh, mm, ss = int(iso[11:13]), int(iso[14:16]), int(iso[17:19])
            target = hh * 3600 + mm * 60 + ss
            local = time.time() % 86400
            offset = target - local
            if abs(offset) > 2:
                print("[clock] 本地时钟偏差 %ds，改用服务端时间基准" % offset)
            clock_synced = True
            return offset
    except Exception as e:
        print("[clock] 同步失败：", e)
    clock_synced = False
    return 0


CLOCK_OFFSET = 0


def now_iso():
    """ISO8601 UTC，带毫秒。time_quality 由 clock_synced 决定。"""
    t = time.time() + CLOCK_OFFSET
    tm = time.gmtime(t)
    ms = int((t - int(t)) * 1000)
    return "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ" % (
        tm[0], tm[1], tm[2], tm[3], tm[4], tm[5], ms
    )


def quality():
    return "synced" if clock_synced else "unsynced"


# ── 采样与上行 ─────────────────────────────────────────────────────────
_seq = 0


def sample_batch(sources=None):
    global _seq
    out = []
    ts = now_iso()
    if not sources or "light" in sources:
        lux = light.read()
        _seq += 1
        out.append({
            "record_id": "obs_%s_%d" % (DEVICE_ID[-6:], _seq),
            "device_id": DEVICE_ID,
            "source": "light",
            "status": "ok" if lux is not None else "failed",
            "captured_at": ts,
            "time_quality": quality(),
            "unit": "lux",
            "value_num": lux,
            "data_origin": "live",
            "seq": _seq,
            "note": None if lux is not None else "ADC 读数异常",
        })
    if not sources or "temp_hum" in sources:
        th = dht.read()
        _seq += 1
        out.append({
            "record_id": "obs_%s_%d" % (DEVICE_ID[-6:], _seq),
            "device_id": DEVICE_ID,
            "source": "temp_hum",
            "status": "ok" if th else "failed",
            "captured_at": ts,
            "time_quality": quality(),
            "unit": "°C / %RH",
            "value_json": {"temp_c": th[0], "humidity": th[1]} if th else None,
            "data_origin": "live",
            "seq": _seq,
            "note": None if th else "DHT22 校验失败",
        })
    if not sources or "imu" in sources:
        tilt = imu.tilt_deg()
        _seq += 1
        out.append({
            "record_id": "obs_%s_%d" % (DEVICE_ID[-6:], _seq),
            "device_id": DEVICE_ID,
            "source": "imu",
            "status": "ok",
            "captured_at": ts,
            "time_quality": quality(),
            "unit": "g",
            "value_json": {"tilt_deg": tilt, "accel_g": 1.0},
            "data_origin": "live",
            "seq": _seq,
        })
    return out


def uplink(batch, backfill=False):
    for o in batch:
        o["delivery"] = "backfill" if backfill else "realtime"
    try:
        r = client.post("/api/ingest", {"device_id": DEVICE_ID, "rssi": net.rssi(), "observations": batch})
        return r and r.get("accepted", 0)
    except Exception as e:
        print("[uplink] 失败，转本地队列：", e)
        queue.push_many(batch)
        return 0


def flush_queue():
    if queue.empty():
        return 0
    batch = queue.pop_all()
    n = uplink(batch, backfill=True)
    print("[backfill] 补传 %d/%d 条，剩余 %d" % (n, len(batch), queue.size()))
    return n


# ── 命令执行 ───────────────────────────────────────────────────────────
def is_expired(cmd):
    """执行前再判一次有效期：宁可少做，也不要执行已经取消的命令。"""
    exp = cmd.get("expires_at")
    if not exp:
        return False
    try:
        # ISO8601 → time.mktime（本机时区按 UTC 处理，服务端时间戳为 UTC）
        y, mo, d = int(exp[0:4]), int(exp[5:7]), int(exp[8:10])
        hh, mi, ss = int(exp[11:13]), int(exp[14:16]), int(exp[17:19])
        target = time.mktime((y, mo, d, hh, mi, ss, 0, 0))
        return time.time() + CLOCK_OFFSET > target
    except Exception:
        return False


def execute(cmd):
    rid = cmd["request_id"]
    action = cmd["action"]
    params = cmd.get("params") or {}

    if is_expired(cmd):
        client.post("/api/device/%s/ack" % DEVICE_ID, {
            "request_id": rid, "state": "failed",
            "error": {"code": "expired_at_device", "message": "命令在设备侧已过期，未执行"},
        })
        print("[cmd] %s 已过期，跳过" % rid)
        return

    try:
        if action == "read_sensors":
            batch = sample_batch(params.get("sources"))
            uplink(batch)
            result = {"observations": [b["record_id"] for b in batch]}
            feedback.play("capture_ok", led, buzzer, vib)

        elif action == "capture_snapshot":
            # ESP32-S3 无摄像头时，由服务端生成合成帧；接 OV2640 后改为本地上传
            result = {"note": "板端无摄像头，取帧由服务端完成", "resolution": params.get("resolution", "vga")}
            feedback.play("capture_ok", led, buzzer, vib)

        elif action == "set_led":
            color = params.get("color", "#22d3ee")
            rgb = (int(color[1:3], 16), int(color[3:5], 16), int(color[5:7], 16))
            led.set(rgb, params.get("brightness", 60), params.get("duration_ms", 1500))
            result = {"led": params, "applied": True}

        elif action == "beep":
            freq = max(config.SAFETY["buzzer_freq_min_hz"], min(config.SAFETY["buzzer_freq_max_hz"], params.get("freq_hz", 1800)))
            dur = min(config.SAFETY["buzzer_duration_max_ms"], params.get("duration_ms", 200))
            buzzer.beep(freq, dur)
            result = {"buzzer": {"freq_hz": freq, "duration_ms": dur}, "applied": True}

        elif action == "stop_all":
            feedback.stop_all(led, buzzer, vib)
            result = {"stopped": True}

        else:
            raise ValueError("unsupported action: %s" % action)

        client.post("/api/device/%s/ack" % DEVICE_ID, {
            "request_id": rid, "state": "completed", "result": result,
        })
        print("[cmd] %s %s 完成" % (action, rid))

    except Exception as e:
        print("[cmd] 执行失败：", e)
        try:
            client.post("/api/device/%s/ack" % DEVICE_ID, {
                "request_id": rid, "state": "failed",
                "error": {"code": "device_error", "message": str(e)},
            })
        except Exception:
            pass
        feedback.play("error", led, buzzer, vib)


def poll_command():
    try:
        r = client.get("/api/device/%s/next-command" % DEVICE_ID)
        cmd = (r or {}).get("command")
        if cmd:
            execute(cmd)
    except Exception:
        pass


# ── 按键：短按采样上报，长按人工中断 ─────────────────────────────────────
def handle_button():
    ev = btn.poll()
    if ev == "short":
        print("[btn] 短按 → 立即采样并上报")
        feedback.play("request_received", led, buzzer, vib)
        uplink(sample_batch())
        # 按键也是一类输入，需要落库，便于「输入—结果—反馈一一对应」
        _seq_local = sample_batch(["imu"])[0]
        _seq_local["source"] = "button"
        _seq_local["value_json"] = {"event": "short_press"}
        _seq_local["record_id"] = _seq_local["record_id"] + "_btn"
        uplink([_seq_local])
    elif ev == "long":
        print("[btn] 长按 → 人工中断")
        feedback.stop_all(led, buzzer, vib)
        try:
            r = client.get("/api/state")
            rid = (r or {}).get("layers", {}).get("L3_context", {}).get("open_command", {}).get("request_id")
            if rid:
                client.post("/api/commands/%s/cancel" % rid, {"reason": "设备侧长按中断"})
                print("[btn] 已取消", rid)
        except Exception as e:
            print("[btn] 取消失败：", e)
        feedback.play("cancelled", led, buzzer, vib)


# ── 主循环 ─────────────────────────────────────────────────────────────
def connect_wifi():
    sta = network.WLAN(network.STA_IF)
    sta.active(True)
    if not sta.isconnected():
        print("[wifi] 连接中…")
        sta.connect(config.WIFI["ssid"], config.WIFI["password"])
        t0 = time.time()
        while not sta.isconnected() and time.time() - t0 < config.WIFI["timeout_s"]:
            time.sleep(0.4)
    if sta.isconnected():
        print("[wifi] 已连接", sta.ifconfig()[0])
        return True
    print("[wifi] 连接失败，进入离线模式（本地功能仍可用）")
    feedback.play("offline", led, buzzer, vib)
    return False


def main():
    global CLOCK_OFFSET
    online = connect_wifi()
    if online:
        CLOCK_OFFSET = sync_clock()
        flush_queue()

    last_sample = time.ticks_ms()
    last_poll = 0
    last_reconnect = time.ticks_ms()

    while True:
        handle_button()

        now = time.ticks_ms()

        # 断网重连：每 10s 试一次，成功就补传
        if not online and time.ticks_diff(now, last_reconnect) > 10_000:
            last_reconnect = now
            online = connect_wifi()
            if online:
                CLOCK_OFFSET = sync_clock()
                flush_queue()
                feedback.play("capture_ok", led, buzzer, vib)

        # 周期采样
        if time.ticks_diff(now, last_sample) >= config.SERVER["sample_interval_ms"]:
            last_sample = now
            if online:
                n = uplink(sample_batch())
                if n == 0:
                    online = False
                    feedback.play("offline", led, buzzer, vib)
            else:
                queue.push_many(sample_batch())

        # 取命令
        if online and time.ticks_diff(now, last_poll) >= config.SERVER["poll_interval_ms"]:
            last_poll = now
            poll_command()

        led.tick()
        buzzer.tick()
        vib.tick()
        time.sleep_ms(20)


try:
    main()
except KeyboardInterrupt:
    feedback.stop_all(led, buzzer, vib)
    print("[exit] 已停止")
