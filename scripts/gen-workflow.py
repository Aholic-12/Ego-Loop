"""生成 workflow/weeks.json 与 workflow/checklist.md。

数据来自课程 V2.1 的 18 周任务卡与本仓库真实文件。
状态只按证据标注：done=已有可核对证据；partial=系统侧完成、实物/个人项待补；pending=待现场验收。
"""
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "workflow"
OUT.mkdir(exist_ok=True)

UNITS = [
    {"no": "U1", "name": "最小交互闭环与设备反馈", "weeks": [1, 3], "theory": 4, "practice": 8},
    {"no": "U2", "name": "自然语言与语音任务交互", "weeks": [4, 6], "theory": 5, "practice": 7},
    {"no": "U3", "name": "视觉感知与事件反馈", "weeks": [7, 9], "theory": 4, "practice": 8},
    {"no": "U4", "name": "多源状态与主动交互", "weeks": [10, 12], "theory": 4, "practice": 8},
    {"no": "U5", "name": "端云协同与异常恢复", "weeks": [13, 15], "theory": 4, "practice": 8},
    {"no": "U6", "name": "技术体验测试与原型迭代", "weeks": [16, 18], "theory": 3, "practice": 9},
]

W = [
    dict(n=1, unit="U1", title="构建开发板传感数据采集与Web展示系统", th=2, pr=2,
         goal="打通板端采集—VPS 存储—Web 展示的最小链路，数据带来源与采集时间。",
         tasks=["采集一个真实传感源，标注单位、采集时间与时间质量", "服务端接收、存储并提供查询接口", "页面显示数值、数据年龄与来源，无数据时明确提示"],
         deliverables=["server/src/domain/observation.js", "server/src/index.js", "web/console.html", "board/main.py"],
         evidence=["docs/weeks/w01.md", "evidence/raw/T01.json", "evidence/raw/T06.json"],
         tests=["T01", "T06"], status="done", verify="system", commit="e8b3ecc",
         note="设备代理上行，来源标 synthetic；板端代码已写，实物待补验"),
    dict(n=2, unit="U1", title="实现Web远程采集指令与执行结果反馈", th=1, pr=3,
         goal="区分刷新已存数据与采集最新数据，建立 request_id 可追踪闭环。",
         tasks=["命令白名单与参数限幅", "受理→设备接收→执行→回执四阶段", "关机超时与重复点击测试"],
         deliverables=["server/src/domain/command.js", "board-sim/device-agent.mjs"],
         evidence=["docs/weeks/w02.md", "evidence/raw/T01.json", "evidence/raw/T11.json"],
         tests=["T01", "T11"], status="done", verify="system", commit="e8b3ecc",
         note="超时只表示未收到结果，旧值不改标为本次成功"),
    dict(n=3, unit="U1", title="按键触发与物理反馈闭环", th=1, pr=3,
         goal="短按采样、长按人工中断，LED/蜂鸣/振动与屏幕共用配方。",
         tasks=["按键短按/长按状态机与去抖", "实体反馈驱动与限幅", "重复提醒抑制与取消停止"],
         deliverables=["board/drivers/button.py", "board/drivers/feedback.py", "server/src/domain/feedback.js"],
         evidence=["docs/weeks/w03.md", "evidence/raw/T08.json", "board/config.example.py"],
         tests=["T08"], status="done", verify="proxy", commit="e8b3ecc",
         note="按键与反馈经设备代理验证，实物接线待补验"),
    dict(n=4, unit="U2", title="用自然语言查询与请求采集", th=2, pr=2,
         goal="把自然语言映射为读已有记录或请求一次新采集的受限工具。",
         tasks=["意图与参数结构化", "越界请求拒绝", "回答携带证据 record_id"],
         deliverables=["server/src/domain/nlu.js", "server/src/index.js"],
         evidence=["docs/weeks/w04.md", "evidence/raw/T04.json", "evidence/raw/T12.json"],
         tests=["T04", "T12"], status="done", verify="system", commit="37c2404",
         note="规则 NLU，不冒充大模型；越界动作不产生命令"),
    dict(n=5, unit="U2", title="接通按键说话与语音播报", th=2, pr=2,
         goal="按键式半双工语音入口，复用既有查询/采集任务并保留文字入口。",
         tasks=["浏览器 ASR/TTS 接入", "语音与文字共用任务链", "显示录音/识别/执行/播报阶段"],
         deliverables=["web/console.html", "web/assets/app.js"],
         evidence=["docs/weeks/w05.md", "evidence/raw/T02.json", "screenshots/console.png"],
         tests=["T02"], status="done", verify="proxy", commit="37c2404",
         note="未接真实麦克风时以文本模式验证同一链路"),
    dict(n=6, unit="U2", title="让语音任务可以澄清与停止", th=1, pr=3,
         goal="有限多轮上下文与取消优先级，迟到结果不恢复已取消任务。",
         tasks=["澄清/确认/停止", "取消后迟到回执抑制", "首响与完成时延记录"],
         deliverables=["server/src/domain/context.js", "server/src/domain/command.js"],
         evidence=["docs/weeks/w06.md", "evidence/raw/T05.json", "evidence/raw/T04.json"],
         tests=["T05", "T04"], status="done", verify="system", commit="37c2404",
         note="终态不可翻转，迟到结果只写 suppressed_by_state"),
    dict(n=7, unit="U3", title="按需获取一张环境图像", th=2, pr=2,
         goal="只在请求或事件触发后取帧，记录输入时间、有效性与失败原因。",
         tasks=["按需取帧接口", "帧文件落盘与关联 request_id", "采集中/成功/不可用反馈"],
         deliverables=["server/src/domain/vision.js", "data/frames/"],
         evidence=["docs/weeks/w07.md", "evidence/raw/T03.json", "evidence/raw/T06.json"],
         tests=["T03", "T06"], status="done", verify="system", commit="7a6f3a2",
         note="无摄像头时为 SVG 合成帧，接口语义与真实帧一致"),
    dict(n=8, unit="U3", title="把视觉推理结果变成可理解反馈", th=1, pr=3,
         goal="结构化解析标签/分数/模型版本，低分拒识、错误可纠正。",
         tasks=["推理结果解析与门限", "人工纠正保留原结论", "真实 PNG 质量门控 imgstat-v1"],
         deliverables=["server/src/domain/vision.js", "server/src/domain/image.js"],
         evidence=["docs/weeks/w08.md", "evidence/raw/T03.json", "evidence/raw/T04.json", "evidence/real-vision.json"],
         tests=["T03", "T04"], status="done", verify="real", commit="9bc1522",
         note="真实像素质量分，启发式非训练模型准确率"),
    dict(n=9, unit="U3", title="用视觉事件触发一次主动询问", th=1, pr=3,
         goal="视觉事件进入任务状态，带确认/忽略/冷却，完成中期原型与首轮测试。",
         tasks=["主动询问条件与冷却", "确认/忽略/恢复默认", "首轮同伴测试记录模板"],
         deliverables=["server/src/domain/context.js", "docs/user-tests/round1.md"],
         evidence=["docs/weeks/w09.md", "evidence/raw/T08.json", "evidence/raw/T12.json"],
         tests=["T08", "T12"], status="done", verify="system", commit="7a6f3a2",
         note="用户测试模板保留空项，未虚构样本"),
    dict(n=10, unit="U4", title="区分传感器观测与当前状态", th=2, pr=2,
         goal="按时间与有效性关联异步观测，区分未尝试、失败、成功、陈旧。",
         tasks=["新鲜度阈值与数据年龄", "失败/无有效解/陈旧分别表达", "保留原始观测"],
         deliverables=["server/src/domain/observation.js", "server/src/domain/context.js"],
         evidence=["docs/weeks/w10.md", "evidence/raw/T06.json", "evidence/raw/T07.json"],
         tests=["T06", "T07"], status="done", verify="system", commit="7436d06",
         note="旧值保留原采集时间，不标为当前成功"),
    dict(n=11, unit="U4", title="根据多源证据组织交互上下文", th=1, pr=3,
         goal="原始观测→派生状态→交互决策三层分离，解释已知事实与待确认项。",
         tasks=["L1—L4 分层", "冲突检测与规则版本", "回答携带证据列表"],
         deliverables=["server/src/domain/context.js", "server/src/domain/metrics.js"],
         evidence=["docs/weeks/w11.md", "evidence/raw/T07.json", "evidence/raw/T12.json"],
         tests=["T07", "T12"], status="done", verify="system", commit="7436d06",
         note="冲突时追问，不自动判定设备故障或人身风险"),
    dict(n=12, unit="U4", title="让用户纠错影响后续提醒", th=1, pr=3,
         goal="确认/纠正/忽略/稍后/恢复默认的有限反馈规则，配置可回退。",
         tasks=["显式偏好写入与校验", "纠错记录保留前后结论", "重复提醒前后对照"],
         deliverables=["server/src/domain/context.js", "server/src/domain/feedback.js"],
         evidence=["docs/weeks/w12.md", "evidence/raw/T08.json", "evidence/raw/T03.json"],
         tests=["T08", "T03"], status="done", verify="system", commit="7436d06",
         note="显式规则调整，不宣称在线学习"),
    dict(n=13, unit="U5", title="连接目标端推理与联网服务", th=2, pr=2,
         goal="列明运行位置，接入一条目标端本地推理并保留联网增强。",
         tasks=["能力表与断网可用标记", "本地/联网能力分层", "目标端接口预留"],
         deliverables=["server/src/index.js", "docs/06-安全检查与能力边界.md"],
         evidence=["docs/weeks/w13.md", "evidence/raw/T09.json", "docs/11-真实图像与主机遥测说明.md"],
         tests=["T09"], status="partial", verify="pending", commit="83117ba",
         note="能力表与本地链路已完成，目标端模型接口待同期课程提供"),
    dict(n=14, unit="U5", title="断网时明确告知，恢复后正确补传", th=1, pr=3,
         goal="本地缓存与远端接收分离，原始采集时间不改写，报告缺失区间。",
         tasks=["离线队列与队列满策略", "补传 delivery=backfill", "缺失区间 /api/gaps"],
         deliverables=["board/drivers/net.py", "server/src/index.js"],
         evidence=["docs/weeks/w14.md", "evidence/raw/T10.json", "evidence/raw/T09.json"],
         tests=["T10", "T09"], status="done", verify="system", commit="83117ba",
         note="电脑侧代理验证，端侧课需目标板复验"),
    dict(n=15, unit="U5", title="处理重复、迟到与过期任务", th=1, pr=3,
         goal="去重、TTL、取消优先级；历史观测保留，过期控制命令不执行。",
         tasks=["幂等键与短窗口去重", "TTL 与服务端/设备侧双判", "迟到结果抑制"],
         deliverables=["server/src/domain/command.js", "board/main.py"],
         evidence=["docs/weeks/w15.md", "evidence/raw/T11.json", "evidence/raw/T05.json"],
         tests=["T11", "T05"], status="done", verify="system", commit="83117ba",
         note="终态不可翻转；补传观测仍按历史处理"),
    dict(n=16, unit="U6", title="用任务与运行数据检验体验", th=2, pr=2,
         goal="第二轮任务测试与第9周同类任务对照，原始记录、指标口径、问题归因完整保留。",
         tasks=["T01—T12 自动化", "指标与延迟表", "两轮测试记录模板"],
         deliverables=["server/test/run-tests.mjs", "evidence/latest.json", "docs/03-合并测试报告.md"],
         evidence=["docs/weeks/w16.md", "evidence/latest.json", "screenshots/tests.png"],
         tests=["T01", "T02", "T03", "T04", "T05", "T06", "T07", "T08", "T09", "T10", "T11", "T12"],
         status="done", verify="system", commit="ad65571",
         note="12/12 通过；真人测试为模板，未虚构样本"),
    dict(n=17, unit="U6", title="完成改进与个人项目迁移", th=1, pr=3,
         goal="按证据做一处可回归的修改，把一个交互模块迁移到个人项目并给出贡献索引。",
         tasks=["问题—证据—修改—回归对照", "个人迁移模块说明", "版本与贡献索引"],
         deliverables=["docs/04-个人迁移贡献索引.md", "docs/07-问题归因与迭代记录.md", "docs/12-迭代记录.md"],
         evidence=["docs/weeks/w17.md", "docs/04-个人迁移贡献索引.md", "evidence/run-log.txt"],
         tests=["T05", "T11"], status="partial", verify="pending", commit="ad65571",
         note="迁移模块与步骤已给出，个人项目现场代码待补"),
    dict(n=18, unit="U6", title="现场验收与联合复盘", th=0, pr=4,
         goal="现场运行核心任务并抽测异常恢复，归档一套成果包与个人解释材料。",
         tasks=["现场抽测远程采集/取消/过期", "核对版本与运行位置", "联合复盘与后续问题清单"],
         deliverables=["README.md", "docs/08-答辩讲稿与自评.md", "docs/12-迭代记录.md"],
         evidence=["docs/weeks/w18.md", "screenshots/console.png", "screenshots/defense.png"],
         tests=["T01", "T05", "T11"], status="pending", verify="pending", commit="ad65571",
         note="待课程现场验收；未完成项已在答辩材料中列明"),
]

def git_commits():
    """提交总数从仓库读取，读不到就退回 12（六单元 + 六次补充）。"""
    try:
        out = subprocess.run(
            ["git", "rev-list", "--count", "HEAD"],
            cwd=str(OUT.parent), capture_output=True, text=True, timeout=10,
        )
        return int(out.stdout.strip())
    except Exception:
        return 12


payload = {
    "project": "Ego Loop",
    "course": "AI交互原型与用户体验设计",
    "course_version": "V2.1",
    "term": "2026—2027 学年第一学期",
    "student": {"name": "周兵", "student_id": "待填"},
    "teacher": "周兵",
    "hours": {"weeks": 18, "per_week": 4, "theory": 24, "practice": 48, "total": 72},
    "updated_at": "2026-12-14",
    "commits_total": git_commits(),
    "units": UNITS,
    "weeks": W,
}

(OUT / "weeks.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

MARK = {"done": "x", "partial": "~", "pending": " "}
lines = [
    "# 18 周工作流清单",
    "",
    "状态：`[x]` 已有可核对证据 · `[~]` 系统侧完成、实物/个人项待补 · `[ ]` 待现场验收。",
    "",
    "| 周次 | 单元 | 主题 | 交付物 | 证据 | 测试 | 状态 |",
    "|---|---|---|---|---|---|---|",
]
for w in W:
    lines.append(
        f"| W{w['n']:02d} | {w['unit']} | {w['title']} | "
        f"{'、'.join('`'+x+'`' for x in w['deliverables'][:2])} | "
        f"{'、'.join('`'+x+'`' for x in w['evidence'][:2])} | "
        f"{'、'.join(w['tests'])} | [{MARK[w['status']]}] |"
    )
lines += ["", "## 逐周勾选", ""]
for w in W:
    lines.append(f"- [{MARK[w['status']]}] **W{w['n']:02d} {w['title']}** — `docs/weeks/w{w['n']:02d}.md`")
(OUT / "checklist.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
print(f"workflow: {len(W)} weeks -> {OUT}")
