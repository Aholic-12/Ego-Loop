"""实体反馈驱动：RGB LED / 蜂鸣器 / 振动。

与服务端 STATE_RECIPES 使用同一套配方名（见 server/src/domain/feedback.js）。
所有执行机构均限幅，并提供 stop_all() 作为人工中断入口。
重要状态不依赖单一颜色或单一声音：LED 效果 + 蜂鸣次数 + 振动三者组合表达。
"""
import machine
import time

# 配方：(闪烁模式, 时长 ms, 蜂鸣 Hz/次数, 振动次数)
RECIPES = {
    "request_received": ("blink", 900, (1200, 1), 0),
    "capture_ok":       ("breathe", 700, (1600, 1), 0),
    "need_confirm":     ("slow_blink", 1500, (1000, 2), 1),
    "error":            ("fast_blink", 2400, (700, 3), 2),
    "offline":          ("slow_breathe", 2500, None, 0),
    "cancelled":        ("double_blink", 800, (900, 1), 0),
    "reminder":         ("pulse", 1800, (1500, 3), 2),
    "stale_warning":    ("blink", 1200, (1000, 2), 1),
}
# 中文别名 → 配方名，避免板端/服务端命名漂移
ALIAS = {"need_confirm": "need_confirm", "need_confirmation": "need_confirm"}


class RgbLed:
    def __init__(self, pin, max_brightness=60):
        try:
            import neopixel
            self.np = neopixel.NeoPixel(machine.Pin(pin), 1)
        except Exception:
            self.np = None
        self.max_brightness = max(0, min(100, max_brightness))
        self.color = (0, 0, 0)
        self.bri = 0
        self.until = 0
        self.mode = "off"
        self.start = 0
        self.duration = 0

    def _write(self, color, bri):
        self.color = color
        self.bri = max(0, min(self.max_brightness, bri))
        if self.np:
            k = self.bri / 100.0
            self.np[0] = (int(color[0] * k), int(color[1] * k), int(color[2] * k))
            self.np.write()

    def set(self, color, brightness=60, duration_ms=1500):
        self.mode = "solid"
        self.start = time.ticks_ms()
        self.duration = duration_ms
        self.until = self.start + duration_ms
        self._write(color, brightness)

    def pattern(self, mode, color, duration_ms):
        self.mode = mode
        self.color = color
        self.start = time.ticks_ms()
        self.duration = duration_ms
        self.until = self.start + duration_ms

    def stop(self):
        self.mode = "off"
        self.until = 0
        self._write((0, 0, 0), 0)

    def tick(self):
        if self.mode == "off":
            return
        now = time.ticks_ms()
        if time.ticks_diff(self.until, now) <= 0:
            self.stop()
            return
        t = (time.ticks_diff(now, self.start) % 1000) / 1000.0
        if self.mode == "blink" or self.mode == "double_blink":
            on = t < 0.5 if self.mode == "blink" else t < 0.22 or (0.35 < t < 0.57)
            self._write(self.color, self.max_brightness if on else 0)
        elif self.mode == "fast_blink":
            self._write(self.color, self.max_brightness if t < 0.35 else 0)
        elif self.mode == "slow_blink":
            self._write(self.color, self.max_brightness if t < 0.25 else 0)
        elif self.mode == "breathe" or self.mode == "slow_breathe":
            wave = (1 - abs(t - 0.5) * 2) if self.mode == "breathe" else (0.5 - abs(t - 0.5))
            self._write(self.color, int(self.max_brightness * max(0, wave)))
        elif self.mode == "pulse":
            self._write(self.color, int(self.max_brightness * (1 - t)))


class Buzzer:
    def __init__(self, pin, safety):
        self.pwm = None
        try:
            self.pwm = machine.PWM(machine.Pin(pin))
            self.pwm.duty(0)
        except Exception as e:
            print("[feedback] 蜂鸣器初始化失败", e)
        self.safety = safety
        self.until = 0

    def beep(self, freq_hz=1800, duration_ms=200):
        fmin = self.safety.get("buzzer_freq_min_hz", 200)
        fmax = self.safety.get("buzzer_freq_max_hz", 4000)
        dmax = self.safety.get("buzzer_duration_max_ms", 2000)
        freq = max(fmin, min(fmax, int(freq_hz)))
        dur = max(0, min(dmax, int(duration_ms)))
        if not self.pwm or dur == 0:
            return
        try:
            self.pwm.freq(freq)
            self.pwm.duty(128)
            self.until = time.ticks_ms() + dur
        except Exception as e:
            print("[feedback] 蜂鸣失败", e)

    def tick(self):
        if self.pwm and self.until and time.ticks_diff(self.until, time.ticks_ms()) <= 0:
            self.pwm.duty(0)
            self.until = 0

    def stop(self):
        if self.pwm:
            self.pwm.duty(0)
        self.until = 0


class Vibration:
    def __init__(self, pin):
        self.pin = None
        try:
            self.pin = machine.Pin(pin, machine.Pin.OUT)
            self.pin.value(0)
        except Exception:
            pass
        self.until = 0

    def buzz(self, duration_ms=120):
        if not self.pin:
            return
        self.pin.value(1)
        self.until = time.ticks_ms() + min(400, duration_ms)

    def tick(self):
        if self.pin and self.until and time.ticks_diff(self.until, time.ticks_ms()) <= 0:
            self.pin.value(0)
            self.until = 0

    def stop(self):
        if self.pin:
            self.pin.value(0)
        self.until = 0


def play(name, led, buzzer, vib, color=None):
    """播放一条配方。未知配方降级为 error，不允许静默失败。"""
    key = ALIAS.get(name, name)
    mode, duration, beep, vib_n = RECIPES.get(key, RECIPES["error"])
    if color is None:
        palette = {
            "request_received": (56, 189, 248), "capture_ok": (34, 197, 94),
            "need_confirm": (245, 158, 11), "error": (239, 68, 68),
            "offline": (100, 116, 139), "cancelled": (14, 165, 233),
            "reminder": (168, 85, 247), "stale_warning": (234, 179, 8),
        }
        color = palette.get(key, (239, 68, 68))
    led.pattern(mode, color, duration)
    if beep:
        buzzer.beep(beep[0], min(300, 120 * beep[1]))
    if vib_n:
        vib.buzz(100 * vib_n)


def stop_all(led, buzzer, vib):
    led.stop()
    buzzer.stop()
    vib.stop()
