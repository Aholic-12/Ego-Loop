"""校验 iterations/ 里的数据与仓库真实文件是否一致。

检查四件事：
1. 每个 evidence 条目的 sha256 与当前文件重算结果一致；
2. evidence.json 里标 exists=true 的文件确实能打开；
3. iterations.json / issues.json 里引用的证据都能在 evidence.json 里找到；
4. commits.json 里的短哈希都能在 git log 里找到。

退出码 0 = 全部一致；1 = 有不一致（打印差异）。
"""
import hashlib
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
IT = ROOT / "iterations"


def load(name):
    p = IT / name
    if not p.exists():
        print(f"FAIL 缺少文件 iterations/{name}")
        sys.exit(1)
    return json.loads(p.read_text(encoding="utf-8"))


def sha(p):
    h = hashlib.sha256()
    with p.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


errors = []
warnings = []

evidence = load("evidence.json")
by_path = {e["path"]: e for e in evidence}

for e in evidence:
    if e.get("kind") in ("api-endpoint", "runtime-artifact"):
        continue  # 接口/运行时产物不是文件证据，不校验哈希
    p = ROOT / e["path"]
    if not p.is_file():
        if e["exists"]:
            errors.append(f"{e['path']}: 标称存在但文件打不开")
        continue
    actual = sha(p)
    if e.get("sha256") != actual:
        errors.append(f"{e['path']}: sha256 不匹配（索引 {e.get('sha256')} / 实际 {actual}）")
    if not e["exists"]:
        errors.append(f"{e['path']}: 文件存在但索引标 exists=false")

for name in ("iterations.json", "issues.json"):
    for row in load(name):
        label = f"{name}:{row.get('id')}"
        for ref in row.get("evidence_refs", []):
            if ref not in by_path:
                warnings.append(f"{label}: 引用 {ref} 不在 evidence.json 中")
            elif not by_path[ref]["exists"]:
                errors.append(f"{label}: 引用了缺失证据 {ref}")

try:
    log = subprocess.run(
        ["git", "log", "--pretty=format:%h"],
        cwd=ROOT, capture_output=True, text=True, timeout=20, check=True,
    ).stdout.splitlines()
except Exception as exc:
    errors.append(f"无法读取 git log: {exc}")
    log = []

for c in load("commits.json"):
    if c["short"] not in log:
        errors.append(f"提交 {c['short']} 不在当前 git history 中")

idx = load("index.json")
if idx["counts"]["evidence_files"] != len(evidence):
    errors.append("index.json 的 evidence_files 与 evidence.json 条目数不一致")

for w in warnings:
    print("WARN", w)
for e in errors:
    print("FAIL", e)

if errors:
    print(f"\n校验失败：{len(errors)} 项错误，{len(warnings)} 项警告")
    sys.exit(1)

print(f"校验通过：{len(evidence)} 个证据哈希一致，{len(log)} 个提交可核对，{len(warnings)} 项警告")
