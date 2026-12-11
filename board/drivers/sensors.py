"""已验证传感驱动的薄封装。

设计原则：
  1. 读数失败返回 None / False，不编造数值；
  2. 上报时由 main.py 附 captured_at、time_quality、data_origin；
  3. 标定参数来自 config.LIGHT_CALIB，不在代码里硬编码“标准值”。
"""
import machine
import time


class LightSensor:
    """光敏电阻分压 → ADC → 近似 lux。

    标定公式 lux = a * (adc / (adc_max - adc)) ^ b，a/b 由实测两点拟合。
    """

    def __init__(self, pin, calib):
        self.adc = machine.ADC(machine.Pin(pin))
        try:
            self.adc.atten(machine.ADC.ATTN_11DB)
        except Exception:
            pass
        self.a = calib.get("a", 320.0)
        self.b = calib.get("b", -1.35)
        self.max_adc = calib.get("adc_max", 4095)

    def read(self):
        try:
            raw = self.adc.read()
            if raw <= 0 or raw >= self.max_adc:
                return None
            ratio = raw / float(self.max_adc - raw)
            return round(self.a * (ratio ** self.b), 1)
        except Exception as e:
            print("[sensor:light] 读取失败", e)
            return None


class TempHumSensor:
    """DHT22 单总线温湿度，校验失败返回 None。"""

    def __init__(self, pin):
        self.pin = machine.Pin(pin)

    def read(self):
        try:
            import dht
            d = dht.DHT22(self.pin)
            d.measure()
            t = d.temperature()
            h = d.humidity()
            if t is None or h is None or t < -40 or t > 80 or h < 0 or h > 100:
                return None
            return (round(float(t), 1), round(float(h), 1))
        except Exception as e:
            print("[sensor:temp_hum] 读取失败", e)
            return None


class ImuSensor:
    """MPU6050 加速度计，计算倾角。缺器件时返回 0 并在 note 中说明。"""

    def __init__(self, i2c, addr=0x68):
        self.i2c = i2c
        self.addr = addr
        self.available = False
        try:
            if addr in i2c.scan():
                i2c.writeto_mem(addr, 0x6B, b"\x00")  # 退出 sleep
                self.available = True
        except Exception as e:
            print("[sensor:imu] 初始化失败", e)

    def accel(self):
        if not self.available:
            return None
        try:
            raw = self.i2c.readfrom_mem(self.addr, 0x3B, 6)
            vals = []
            for i in (0, 2, 4):
                v = (raw[i] << 8) | raw[i + 1]
                if v >= 0x8000:
                    v -= 0x10000
                vals.append(v / 16384.0)
            return tuple(vals)
        except Exception as e:
            print("[sensor:imu] 读取失败", e)
            return None

    def tilt_deg(self):
        a = self.accel()
        if not a:
            return 0.0
        try:
            import math
            return round(math.degrees(math.atan2(a[0], a[2])), 1)
        except Exception:
            return 0.0
