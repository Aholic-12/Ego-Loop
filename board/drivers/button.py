"""按键：短按=采样上报，长按=人工中断（安全通道）。"""
import machine
import time


class Button:
    def __init__(self, pin, long_press_ms=1500, active_low=True):
        self.pin = machine.Pin(pin, machine.Pin.IN, machine.Pin.PULL_UP)
        self.active_low = active_low
        self.long_press_ms = long_press_ms
        self.down_at = None
        self._last = self._pressed()
        self.consumed_long = False

    def _pressed(self):
        v = self.pin.value()
        return (v == 0) if self.active_low else (v == 1)

    def poll(self):
        """返回 'short' / 'long' / None，每个动作只上报一次。"""
        p = self._pressed()
        now = time.ticks_ms()
        ev = None

        if p and not self._last:
            self.down_at = now
            self.consumed_long = False
        elif p and self.down_at is not None:
            held = time.ticks_diff(now, self.down_at)
            if held >= self.long_press_ms and not self.consumed_long:
                self.consumed_long = True
                ev = "long"
        elif not p and self._last:
            if self.down_at is not None and not self.consumed_long:
                if time.ticks_diff(now, self.down_at) >= 40:  # 去抖
                    ev = "short"
            self.down_at = None
            self.consumed_long = False

        self._last = p
        return ev
