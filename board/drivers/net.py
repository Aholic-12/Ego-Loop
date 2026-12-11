"""HTTP 传输与离线队列。

队列保存“原始采集时间”，补传时使用 delivery=backfill；服务端不会把补传
当成当前观测。队列满时丢弃最旧项并累计 dropped，报告中如实说明缺失。
"""
import json
import network

try:
    import urequests as requests
except Exception:
    requests = None


class HttpClient:
    def __init__(self, base_url, timeout=6):
        self.base = base_url.rstrip("/")
        self.timeout = timeout

    def _request(self, method, path, payload=None):
        if requests is None:
            raise RuntimeError("urequests 不可用")
        url = self.base + path
        data = None
        headers = {}
        if payload is not None:
            data = json.dumps(payload)
            headers = {"Content-Type": "application/json"}
        r = requests.request(method, url, data=data, headers=headers, timeout=self.timeout)
        try:
            if r.status_code >= 400:
                raise RuntimeError("HTTP %d: %s" % (r.status_code, r.text[:120]))
            return r.json()
        finally:
            r.close()

    def get(self, path):
        return self._request("GET", path)

    def post(self, path, payload):
        return self._request("POST", path, payload)


class OfflineQueue:
    """本地环形队列，容量有限，超出后丢最旧。"""

    def __init__(self, max_items=120):
        self.max_items = max_items
        self.items = []
        self.dropped = 0

    def push_many(self, batch):
        for item in batch:
            if len(self.items) >= self.max_items:
                self.items.pop(0)
                self.dropped += 1
            self.items.append(item)

    def empty(self):
        return len(self.items) == 0

    def size(self):
        return len(self.items)

    def pop_all(self):
        out = self.items
        self.items = []
        return out

    def stats(self):
        return {"queued": len(self.items), "dropped": self.dropped}


def rssi():
    """返回 dBm；拿不到时返回 None，绝不填假值。"""
    try:
        sta = network.WLAN(network.STA_IF)
        if sta.isconnected():
            return sta.status("rssi")
    except Exception:
        pass
    return None
