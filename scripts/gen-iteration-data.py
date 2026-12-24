"""从仓库真实文件生成可核验的迭代数据与证据索引。

输出（全部写入 iterations/）：
  iterations.json   阶段迭代 I0—I8，关联证据 / 问题 / 提交 / 周次
  issues.json       问题—证据—修改—回归 14 条，来自 docs/07 表格
  commits.json      git log 真实提交，含哈希、时间、主题
  evidence.json     证据文件索引：真实 sha256、字节数、mtime、是否存在
  ledger.md         人读账本，由上面四份 JSON 渲染
  README.md         数据字典与核验方法

原则：不手写数字、不编造路径。证据路径必须能在仓库里打开，
打不开的标 exists=false 并进入 ledger 的「缺失证据」清单。
"""
import hashlib
import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "iterations"
OUT.mkdir(exist_ok=True)
GENERATED_AT = datetime.now(timezone.utc).isoformat(timespec="seconds")


def read(rel):
    p = ROOT / rel
    return p.read_text(encoding="utf-8") if p.exists() else ""


def cells(line):
    """解析 markdown 表格行，返回去空白的单元格。"""
    return [c.strip() for c in line.strip().strip("|").split("|")]


def rel(path):
    return str(path.relative_to(ROOT)).replace("\\", "/")


def resolve_refs(text):
    """把文档里的反引号引用解析成仓库真实路径。

    T08.json / observation.js 这类简写按文件名搜索补全；
    screenshots/ / workflow/ 这类目录展开为目录内文件；
    /api/xxx 保留为接口引用（不是文件证据，单独标注）。
    解析不到的原样保留，在校验脚本里以缺失暴露。
    """
    out = []
    for raw in re.findall(r"`([^`]+)`", text or ""):
        s = raw.strip().strip("，。；、 ")
        if not s or " " in s:
            continue
        if s.startswith("/api/"):
            out.append(s)  # 接口引用，build_evidence 里单独标注
            continue
        # 纯代码符号（pattern / pollAll() / imgstat-v1）不是证据文件，
        # 它们已经留在问题描述文本里，不进 evidence_refs。
        if not re.search(r"\.(json|md|png|jpg|py|js|mjs|txt|log)$", s) and "/" not in s:
            if re.fullmatch(r"T\d{2}", s):
                candidate = ROOT / "evidence" / "raw" / f"{s}.json"
                if candidate.is_file():
                    out.append(f"evidence/raw/{s}.json")
            continue
        if "*" in s:
            for p in sorted(ROOT.glob(s)):
                if p.is_file():
                    out.append(rel(p))
            continue
        p = ROOT / s
        if p.is_dir():
            for f in sorted(p.rglob("*")):
                if f.is_file():
                    out.append(rel(f))
            continue
        if p.is_file():
            out.append(s)
            continue
        if "/" in s and not re.fullmatch(r"T\d{2}\.json", s):
            out.append(s)
            continue
        # 裸文件名：在仓库中搜索同名文件（排除生成物目录）
        matches = [
            m for m in ROOT.rglob(s)
            if m.is_file() and "iterations" not in rel(m).split("/")
        ]
        if matches:
            out += sorted(rel(m) for m in matches)
            continue
        out.append(s)
    return sorted(set(out))


def sha256_of(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


# ── 1. 真实提交 ──────────────────────────────────────────────────
def build_commits():
    fmt = "%H%x1f%aI%x1f%s"
    try:
        raw = subprocess.run(
            ["git", "log", f"--pretty=format:{fmt}"],
            cwd=ROOT, capture_output=True, text=True, timeout=20, check=True,
        ).stdout
    except Exception:
        raw = ""
    commits = []
    for line in raw.splitlines():
        parts = line.split("\x1f")
        if len(parts) != 3:
            continue
        full, date, subject = parts
        try:
            files = subprocess.run(
                ["git", "show", "--pretty=format:", "--name-only", full],
                cwd=ROOT, capture_output=True, text=True, timeout=20,
            ).stdout
            changed = [f for f in files.splitlines() if f.strip()]
        except Exception:
            changed = []
        unit = re.match(r"(U[1-6])\s", subject)
        commits.append({
            "sha": full,
            "short": full[:7],
            "date": date,
            "subject": subject,
            "unit": unit.group(1) if unit else None,
            "changed_files": changed,
            "changed_count": len(changed),
        })
    return commits


COMMITS = build_commits()
COMMIT_BY_SHORT = {c["short"]: c for c in COMMITS}
COMMITS_BY_UNIT = {}
for c in COMMITS:
    if c["unit"]:
        COMMITS_BY_UNIT.setdefault(c["unit"], c["short"])


# ── 2. 问题记录（docs/07 表格） ──────────────────────────────────
def build_issues():
    issues = []
    for line in read("docs/07-问题归因与迭代记录.md").splitlines():
        if not re.match(r"^\|\s*\d+\s*\|", line):
            continue
        c = cells(line)
        if len(c) < 5:
            continue
        issue_id = int(c[0])
        refs = []
        for cell_text in (c[2], c[3], c[4]):
            refs += resolve_refs(cell_text)
        for t in re.findall(r"\bT(\d{2})\b", " ".join(c)):
            refs.append(f"evidence/raw/T{t}.json")
        issues.append({
            "id": issue_id,
            "category": c[1],
            "problem": c[2],
            "fix": c[3],
            "regression": c[4],
            "evidence_refs": sorted(set(refs)),
        })
    return issues


ISSUES = build_issues()


# ── 3. 阶段迭代（docs/12 表格 + 周次数据） ────────────────────────
WEEKS = json.loads(read("workflow/weeks.json") or "{}")


def parse_weeks(period):
    nums = [int(n) for n in re.findall(r"\d+", period)]
    if not nums:
        return []
    if len(nums) == 1:
        return [nums[0]]
    return list(range(nums[0], nums[1] + 1))


def build_iterations():
    out = []
    for line in read("docs/12-迭代记录.md").splitlines():
        if not re.match(r"^\|\s*I\d+\s*\|", line):
            continue
        c = cells(line)
        if len(c) < 5:
            continue
        iid, period, goal, change, ev_cell = c[:5]
        refs = []
        for cell_text in (change, ev_cell):
            refs += resolve_refs(cell_text)
        for t in re.findall(r"\bT(\d{2})\b", ev_cell):
            refs.append(f"evidence/raw/T{t}.json")
        refs = sorted(set(refs))
        weeks = parse_weeks(period)

        # 提交：单元提交按 U1—U6 映射，后续补充提交按主题关键词归属
        sha_list = []
        unit_no = None
        if weeks:
            unit_no = next((w["unit"] for w in WEEKS.get("weeks", []) if w["n"] == weeks[0]), None)
        if unit_no and unit_no in COMMITS_BY_UNIT:
            sha_list = [COMMITS_BY_UNIT[unit_no]]
        keyword = {
            "I2": ["视觉", "imgstat"],
            "I6": ["真实", "遥测", "CI"],
            "I7": ["更名", "Ego Loop", "视觉"],
            "I8": ["作业", "档案", "工作流"],
        }.get(iid, [])
        for cobj in COMMITS:
            if any(k.lower() in cobj["subject"].lower() for k in keyword):
                if cobj["short"] not in sha_list:
                    sha_list.append(cobj["short"])

        # 弱关联：仅按证据路径重叠推断，用于检索，不表示因果归属
        issue_ids = [
            i["id"] for i in ISSUES
            if set(i["evidence_refs"]) & set(refs)
        ]
        out.append({
            "id": iid,
            "period": period,
            "goal": goal,
            "changes": change,
            "weeks": weeks,
            "unit": unit_no,
            "commits": sha_list,
            "related_issue_ids_by_shared_evidence": issue_ids,
            "evidence_refs": refs,
            "evidence_count": len(refs),
            "status": "documented",
        })
    return out


ITERATIONS = build_iterations()


# ── 4. 证据索引（真实哈希） ───────────────────────────────────────
def collect_paths():
    paths = set()
    for r in ITERATIONS:
        paths.update(r["evidence_refs"])
    for i in ISSUES:
        paths.update(i["evidence_refs"])
    for w in WEEKS.get("weeks", []):
        paths.update(w.get("evidence", []))
        paths.update(w.get("deliverables", []))
    for d in ("evidence", "screenshots", "docs/weeks", "docs/user-tests", "workflow"):
        base = ROOT / d
        if base.exists():
            for p in base.rglob("*"):
                if p.is_file() and "frames" not in str(p) or (p.is_file() and p.suffix == ".png"):
                    paths.add(str(p.relative_to(ROOT)).replace("\\", "/"))
    # 已知文档路径
    for p in (ROOT / "docs").glob("*.md"):
        paths.add(f"docs/{p.name}")
    for name in ("README.md", "CHANGELOG.md", "server/test/run-tests.mjs", "scripts/gen-iteration-data.py"):
        paths.add(name)
    return sorted(p for p in paths if p)


def kind_of(rel):
    if rel.startswith("evidence/raw/"):
        return "test-case-raw"
    if rel in ("evidence/latest.json",) or rel.startswith("evidence/run-"):
        return "test-run"
    if rel.startswith("evidence/frames/") or "real-vision" in rel:
        return "image-evidence"
    if rel.startswith("docs/weeks/"):
        return "weekly-record"
    if rel.startswith("docs/user-tests/"):
        return "user-test-template"
    if rel.startswith("screenshots/"):
        return "screenshot"
    if rel.startswith("workflow/"):
        return "workflow-data"
    if rel.endswith(".md"):
        return "document"
    if rel.endswith(".py") or rel.endswith(".mjs") or rel.endswith(".js"):
        return "source"
    return "other"


def source_of(rel):
    if "real-vision" in rel or rel.startswith("evidence/frames/"):
        return "real-pixels"
    if "latest.json" in rel or rel.startswith("evidence/raw/") or rel.startswith("evidence/run-"):
        return "automated-run"
    if rel.startswith("docs/user-tests/"):
        return "template-unfilled"
    if rel.startswith("screenshots/"):
        return "screen-capture"
    return "repository-file"


def build_evidence():
    items = []
    for rel in collect_paths():
        if rel.startswith("data/"):
            items.append({
                "path": rel,
                "exists": (ROOT / rel).exists(),
                "kind": "runtime-artifact",
                "source": "runtime-generated",
                "note": "服务端运行时生成，按 .gitignore 不入库；不作为可核对证据",
                "referenced_by": {
                    "iterations": [i["id"] for i in ITERATIONS if rel in i["evidence_refs"]],
                    "issues": [i["id"] for i in ISSUES if rel in i["evidence_refs"]],
                    "weeks": [w["n"] for w in WEEKS.get("weeks", []) if rel in w.get("evidence", [])],
                },
                "sha256": None,
                "bytes": 0,
                "modified_at": None,
            })
            continue
        if rel.startswith("/api/"):
            items.append({
                "path": rel,
                "exists": True,
                "kind": "api-endpoint",
                "source": "api-contract",
                "note": "接口引用，不是文件证据；可用 curl 对该路径核对响应",
                "referenced_by": {
                    "iterations": [i["id"] for i in ITERATIONS if rel in i["evidence_refs"]],
                    "issues": [i["id"] for i in ISSUES if rel in i["evidence_refs"]],
                    "weeks": [],
                },
                "sha256": None,
                "bytes": 0,
                "modified_at": None,
            })
            continue
        p = ROOT / rel
        exists = p.is_file()
        item = {
            "path": rel,
            "exists": exists,
            "kind": kind_of(rel),
            "source": source_of(rel),
            "referenced_by": {
                "iterations": [i["id"] for i in ITERATIONS if rel in i["evidence_refs"]],
                "issues": [i["id"] for i in ISSUES if rel in i["evidence_refs"]],
                "weeks": [w["n"] for w in WEEKS.get("weeks", []) if rel in w.get("evidence", [])],
            },
        }
        if exists:
            st = p.stat()
            item.update({
                "sha256": sha256_of(p),
                "bytes": st.st_size,
                "modified_at": datetime.fromtimestamp(st.st_mtime, timezone.utc).isoformat(timespec="seconds"),
            })
        else:
            item.update({"sha256": None, "bytes": 0, "modified_at": None})
        items.append(item)
    return items


EVIDENCE = build_evidence()
EVIDENCE_BY_PATH = {e["path"]: e for e in EVIDENCE}


# ── 5. 输出 ──────────────────────────────────────────────────────
def dump(name, data):
    (OUT / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


LATEST = json.loads(read("evidence/latest.json") or "{}")
TESTS = {
    "run_id": LATEST.get("run_id"),
    "duration_ms": LATEST.get("duration_ms"),
    "totals": LATEST.get("totals", {}),
    "case_ids": [c.get("id") for c in LATEST.get("cases", [])],
    "source": "evidence/latest.json",
}

index = {
    "title": "期末考核作业 · 迭代数据与证据索引",
    "course": WEEKS.get("course", "AI交互原型与用户体验设计"),
    "course_version": WEEKS.get("course_version", "V2.1"),
    "student": WEEKS.get("student", {"name": "郑镰凯", "student_id": "2023400176"}),
    "generated_at": GENERATED_AT,
    "generator": "scripts/gen-iteration-data.py",
    "counts": {
        "iterations": len(ITERATIONS),
        "issues": len(ISSUES),
        "commits": len(COMMITS),
        "evidence_files": len(EVIDENCE),
        "evidence_present": sum(1 for e in EVIDENCE if e["exists"]),
        "evidence_missing": sum(1 for e in EVIDENCE if not e["exists"]),
        "weeks": len(WEEKS.get("weeks", [])),
    },
    "files": {
        "iterations": "iterations.json",
        "issues": "issues.json",
        "commits": "commits.json",
        "evidence": "evidence.json",
        "tests": "tests.json",
    },
}

dump("iterations.json", ITERATIONS)
dump("issues.json", ISSUES)
dump("commits.json", COMMITS)
dump("evidence.json", EVIDENCE)
dump("tests.json", TESTS)
dump("index.json", index)

missing = [e["path"] for e in EVIDENCE if not e["exists"]]
ledger = [
    "# 迭代数据账本",
    "",
    f"由 `{index['generator']}` 于 {GENERATED_AT} 从仓库真实文件生成。数字、哈希、提交均自动提取，不手工填写。",
    "",
    f"- 阶段迭代 **{len(ITERATIONS)}** 轮（I0—I8）",
    f"- 具体问题 **{len(ISSUES)}** 条（问题—证据—修改—回归）",
    f"- 真实提交 **{len(COMMITS)}** 个",
    f"- 证据文件 **{index['counts']['evidence_present']}** 个存在 / **{len(missing)}** 个缺失",
    "",
    "## 阶段迭代",
    "",
    "| 轮次 | 周次 | 目标 | 改动 | 证据数 | 共享证据的问题（弱关联） | 提交 |",
    "|---|---|---|---|---:|---|---|",
]
for it in ITERATIONS:
    period = it["period"].replace("|", "/")
    ledger.append(
        f"| {it['id']} | {period} | {it['goal']} | {it['changes'].replace('|', '/')} "
        f"| {it['evidence_count']} | {','.join(map(str, it['related_issue_ids_by_shared_evidence'])) or '—'} "
        f"| {','.join(it['commits']) or '—'} |"
    )
ledger += [
    "",
    "## 问题—证据—修改—回归",
    "",
    "| # | 分类 | 问题 | 修改 | 回归 | 证据（存在性） |",
    "|---|---|---|---|---|---|",
]
for i in ISSUES:
    states = " / ".join(
        f"{p}:{'OK' if EVIDENCE_BY_PATH.get(p, {}).get('exists') else 'MISSING'}"
        for p in i["evidence_refs"][:3]
    ) or "—"
    ledger.append(
        f"| {i['id']} | {i['category']} | {i['problem'].replace('|', '/')} "
        f"| {i['fix'].replace('|', '/')} | {i['regression'].replace('|', '/')} | {states} |"
    )
ledger += [
    "",
    "## 测试记录",
    "",
    f"- run_id：`{TESTS['run_id']}`",
    f"- 结果：{TESTS['totals'].get('pass', 0)}/{TESTS['totals'].get('total', 0)}，耗时 {TESTS['duration_ms']} ms",
    f"- 用例：{', '.join(TESTS['case_ids'])}",
    "",
    "## 证据完整性",
    "",
]
if missing:
    ledger.append("以下引用在仓库中找不到，按缺失处理（未当成证据）：")
    ledger += [f"- `{p}`" for p in missing]
else:
    ledger.append("所有被引用的证据文件均可在仓库中打开，并已记录 sha256 与字节数。")
ledger.append("")
(OUT / "ledger.md").write_text("\n".join(ledger), encoding="utf-8")

readme = """# 迭代数据与证据索引

这里不是页面素材，是**可以直接写进仓库、供逐项核验的数据**。四份 JSON 分别回答四个问题：

| 文件 | 回答什么 |
|---|---|
| `iterations.json` | 迭代了几轮？每轮目标、改动、关联的问题、提交哈希、证据路径 |
| `issues.json` | 每次修改是因为什么问题？证据是什么？回归结果指向哪个原始记录 |
| `commits.json` | 仓库里真实有哪些提交？每个提交改了哪些文件 |
| `evidence.json` | 每个证据文件的真实路径、sha256、字节数、修改时间、被谁引用、是否存在 |
| `tests.json` | 最近一次 T01—T12 的汇总（直接从 `evidence/latest.json` 提取） |
| `index.json` | 生成时间、统计与文件清单 |
| `ledger.md` | 上面数据的可读账本，由脚本渲染，不手工维护 |

## 怎么重新生成

```bash
python scripts/gen-iteration-data.py
bash scripts/verify-iteration-data.py     # 校验哈希与引用
```

生成脚本从这三个真实来源取数，不写死数字：

1. `docs/12-迭代记录.md` 的 I0—I8 表格 → 阶段迭代；
2. `docs/07-问题归因与迭代记录.md` 的问题表 → 问题—证据—修改—回归；
3. `git log` → 提交哈希与变更文件；`evidence/` → 测试原始记录与 sha256。

## 字段口径

- `evidence_refs` 里的路径**必须能在仓库中打开**。打不开的会在 `evidence.json` 标 `exists=false`，并进入 `ledger.md` 的缺失清单，不会被当成证据。
- `evidence.json` 的 `source` 标注数据性质：`real-pixels` = 真实像素，`automated-run` = 脚本实跑，`template-unfilled` = 空模板，`screen-capture` = 屏幕截图，`repository-file` = 仓库文件。真实与仿真分开标记，不混为一谈。
- `issues.json` 的 `regression` 是原始记录里的实际结果，不写「已解决」这种无证据的结论。
- `iterations.json` 的 `related_issue_ids_by_shared_evidence` 只按证据路径重叠推断，**不表示因果归属**；要确认某问题属于哪一轮，看该问题的 `fix` 与迭代的 `changes` 文本。
- `commits.json` 来自 `git log`，`changed_files` 来自 `git show`，可对照仓库历史。

## 诚实边界

视觉 `stub-v0` 与 `imgstat-v1` 是两条路径；设备行为由电脑代理验证；用户测试模板未填。这些状态在数据里以 `source` 与缺失清单体现，不把仿真写成实物。
"""
(OUT / "README.md").write_text(readme, encoding="utf-8")

print(f"iterations: {len(ITERATIONS)}  issues: {len(ISSUES)}  commits: {len(COMMITS)}")
print(f"evidence: {index['counts']['evidence_present']} present / {len(missing)} missing")
if missing:
    print("missing:", ", ".join(missing[:8]))
print("->", OUT)
