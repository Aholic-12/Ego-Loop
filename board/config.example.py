# Ego Link 板端配置示例
# 复制为 config.py 后按实际接线修改；config.py 已在 .gitignore 中，避免密钥进入公共仓库。

WIFI = {
    "ssid": "YOUR_WIFI_SSID",
    "password": "YOUR_WIFI_PASSWORD",
    "timeout_s": 15,
}

# VPS 服务地址（不要带结尾斜杠）
SERVER = {
    "base_url": "http://192.168.1.100:8787",
    "device_id": "egolink-dev-01",
    "http_timeout_s": 6,
    "poll_interval_ms": 800,      # 取命令轮询间隔
    "sample_interval_ms": 5000,   # 采样上行间隔
}

# ── 引脚（ESP32-S3-DevKitC-1 / N16R8）──
PINS = {
    "light_adc": 4,        # ADC1_CH3，接光敏电阻分压
    "dht_data": 5,         # DHT22 数据脚
    "i2c_scl": 6,          # MPU6050 SCL
    "i2c_sda": 7,          # MPU6050 SDA
    "button": 0,           # BOOT 键复用为交互键（低电平有效）
    "led": 48,             # 板载 WS2812
    "buzzer": 47,          # 无源蜂鸣器（PWM）
    "vibration": 21,       # 振动马达（NPN 驱动）
}

# 光敏电阻分压参数：lux = a * (adc/ (1023-adc)) ^ b，按实测两点标定
LIGHT_CALIB = {"a": 320.0, "b": -1.35, "adc_max": 4095}

# 反馈配方：必须与服务端 server/src/domain/feedback.js 的 STATE_RECIPES 一一对应
FEEDBACK = {
    "request_received": {"color": (56, 189, 248), "effect": "blink", "times": 1, "buzzer": (2200, 60, 1)},
    "capture_ok":       {"color": (34, 197, 94),  "effect": "solid", "times": 1, "buzzer": (1800, 80, 1)},
    "need_confirm":     {"color": (245, 158, 11), "effect": "breathe", "times": 1, "buzzer": (1200, 90, 2)},
    "error":            {"color": (239, 68, 68),  "effect": "fast_blink", "times": 6, "buzzer": (700, 160, 3)},
    "offline":          {"color": (100, 116, 139), "effect": "slow_breathe", "times": 1, "buzzer": None},
    "cancelled":        {"color": (14, 165, 233), "effect": "double_blink", "times": 2, "buzzer": (900, 60, 1)},
    "reminder":         {"color": (168, 85, 247), "effect": "pulse", "times": 3, "buzzer": (1500, 100, 3)},
    "stale_warning":    {"color": (234, 179, 8),  "effect": "blink", "times": 3, "buzzer": (1000, 80, 2)},
}

# 安全限制：执行机构限幅，且必须提供人工中断
SAFETY = {
    "led_brightness_max": 60,      # 0-100，避免晃眼
    "buzzer_duration_max_ms": 2000,
    "buzzer_freq_min_hz": 200,
    "buzzer_freq_max_hz": 4000,
    "queue_max_items": 120,        # 离线队列上限，超出丢最旧并计数
    "long_press_ms": 1500,         # 长按 = 人工中断当前反馈
}
