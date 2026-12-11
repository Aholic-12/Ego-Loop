"""生成 docs/weeks/w01..w18.md（18 周逐周任务与证据）。

内容取材于课程 V2.1 授课计划 + 本仓库真实文件与测试记录；
每周都写清「本周做什么 / 改了哪些文件 / 证据在哪 / 测了什么 / 问题与修复 / 下周」。
电脑仿真与真实板端验证严格分栏，不把模拟结果写成实物结果。
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "weeks"
OUT.mkdir(parents=True, exist_ok=True)

W = [
    dict(n=1, title="构建开发板传感数据采集与Web展示系统", hp="2/2",
         summary="建立板端—VPS—Web最小链路：一个真实传感源采集、服务端接收存储、页面按时间与来源展示。",
         impl=["`server/src/db.js`：SQLite 原始观测表，最小字段含 device_id / source / record_id / captured_at / time_quality / received_at / unit / status / data_origin / 载荷。",
               "`server/src/domain/observation.js`：来源标注与校验；来源缺失一律降级 synthetic 并在 note 留痕，绝不默认当成真实数据。",
               "`server/src/index.js`：`/api/ingest`、`/api/observations`、`/api/state` 与静态页面托管。",
               "`web/index.html` + `web/assets/app.js`：传感矩阵显示数值、单位、数据年龄与来源；无数据时显示“未尝试/无有效观测”而不是旧值。",
               "`board/main.py` + `board/drivers/sensors.py`：MicroPython 采集与驱动薄封装，读数失败返回 None。"],
         evidence=["`evidence/raw/T01.json`：真实采集上行与页面值对应（a 段）。",
                   "`data/egolink.db`：服务端原始记录；`data/frames/`：视觉帧样例。",
                   "截图：`screenshots/console.png`（见桌面资料夹同版本副本）。"],
         tests="T01a 采集值—VPS 原始记录—页面三处一致；停止采集后旧值保留原采集时间并标注未更新。",
         issues="首轮联调发现设备未声明来源时页面会显示“—”；已改为 synthetic + origin_not_declared，避免把旧值误认为当前值。",
         next="第2周在同一工程增加带 request_id 的远程采集，不重写通信层。"),
    dict(n=2, title="实现Web远程采集指令与执行结果反馈", hp="1/3",
         summary="区分“刷新已存数据”和“采集一次最新数据”，建立可追踪的 request_id 命令闭环。",
         impl=["`server/src/domain/command.js`：命令表、request_id、expires_at、状态机与 ACTIONS 白名单。",
               "`/api/commands` 创建、`/api/device/:id/next-command` 取令、`/api/device/:id/ack` 回执；页面任务时间轴显示受理→设备接收→完成/失败/超时。",
               "`board-sim/device-agent.mjs`：设备代理轮询并执行，回执关联本次请求；支持 offline 开关。",
               "服务端 sweepExpired() 在读取前清扫过期命令，避免页面出现“早已超时仍在排队”的假状态。"],
         evidence=["`evidence/raw/T01.json`：T01b 暂停周期上报后点击采集，新观测关联本次 request_id；T01c 关机请求超时且旧值不改标成功。",
                   "`evidence/raw/T11.json`：重复点击合并为同一 request_id。"],
         tests="T01b/T01c、T11：关机超时、重复点击、旧任务不覆盖新状态。",
         issues="调试初期遗留排队命令干扰断言；改为测试开始前 pollAll 清空队列，并在读取前统一 sweepExpired。",
         next="第3周增加按键触发与实体反馈；第6周再深化取消与迟到结果。"),
    dict(n=3, title="按键触发与物理反馈闭环", hp="1/3",
         summary="短按采样上报、长按人工中断；LED/蜂鸣/振动与屏幕共用同一套反馈配方。",
         impl=["`board/drivers/button.py`：短按/长按状态机，40 ms 去抖，长按 1500 ms 触发安全中断。",
               "`board/drivers/feedback.py`：RGB LED / 蜂鸣 / 振动驱动，执行机构限幅，stop_all() 提供人工中断。",
               "`server/src/domain/feedback.js`：STATE_RECIPES 配方表、重复抑制、cancelFeedback()；`web/assets/app.js` 反馈通道显示灯色圆点。",
               "反馈不依赖单一颜色或声音：灯效 + 蜂鸣次数 + 振动组合表达，满足安全要求。"],
         evidence=["`evidence/raw/T08.json`：同一事件重复触发被抑制，三种通道首次提醒可追溯。",
                   "`board/config.example.py`：限幅参数与长按阈值。"],
         tests="按键短按产生输入观测；长按取消当前任务；重复事件不持续打扰。",
         issues="蜂鸣初始实现把次数写进 message 字段导致页面显示 undefined；已改为独立 pattern 字段并复测。",
         next="第4周用自然语言复用已有的查询/采集工具，不新增底层协议。"),
    dict(n=4, title="用自然语言查询与请求采集", hp="2/2",
         summary="接入运行时语言能力，把自然语言映射为“读已有记录”或“请求一次新采集”的受限工具。",
         impl=["`server/src/domain/nlu.js`：INTENTS 意图表与参数校验，区分 query / capture / cancel / refuse；越界动作 decision=refuse。",
               "`/api/chat` 输出结构化 decision、request_id 与证据 record_id；无设备完成证据时不回复“已采集成功”。",
               "工具白名单在 `command.js` ACTIONS 中统一约束，参数限幅在服务端完成。"],
         evidence=["`evidence/raw/T04.json`：越界请求（打开门锁）被拒绝且不产生命令。",
                   "`evidence/raw/T12.json`：查询回复携带 4 条证据 record_id。"],
         tests="T04：bad_source / bad_value / unknown_device 三类异常输入被拒绝；T12：回答可追溯到观测。",
         issues="“拍一张图”未被采集意图正则命中；已补充“张”字模式并回归通过。",
         next="第5周在既有任务链路上接按键说话与语音播报，保留文字入口。"),
    dict(n=5, title="接通按键说话与语音播报", hp="2/2",
         summary="按键式半双工语音：SpeechRecognition 产生文本 → 复用第4周任务 → TTS 播报，并保留文字入口。",
         impl=["`web/index.html` 操作区加入语音按钮与文字输入框；`web/assets/app.js` 记录 actor=voice / text。",
               "`/api/chat` 对两种入口使用同一套任务处理与 request_id；页面显示录音、识别、执行、播放四个阶段。",
               "音频来源与运行位置在测试记录中标注为浏览器侧 ASR/TTS，未把浏览器识别当成服务端模型。"],
         evidence=["`evidence/raw/T02.json`：语音请求映射到 capture_snapshot（actor=voice）并完成；文字入口同样可用。",
                   "`screenshots/console-operations.png`：操作区截图。"],
         tests="T02：同一句任务分别走语音与文字入口，request_id 各自独立且结果一致。",
         issues="未接真实麦克风时浏览器 ASR 不可用；测试以文本模式验证同一链路，并在报告中如实标注。",
         next="第6周增加澄清、停止和迟到结果隔离。"),
    dict(n=6, title="让语音任务可以澄清与停止", hp="1/3",
         summary="有限多轮任务上下文 + 取消优先级：可澄清、可停止、取消后的迟到结果不重新播报。",
         impl=["`server/src/domain/context.js`：L3 上下文包含 step、open_command、pending_confirm 与有效期。",
               "`/api/commands/:id/cancel` 与 `/api/commands/:id/accept`：取消优先于完成；迟到 ack 被抑制并写入 suppressed_by_state。",
               "`server/src/domain/feedback.js` cancelFeedback()：取消时立即停止播报，不产生新的提醒。"],
         evidence=["`evidence/raw/T05.json`：取消后迟到回执 suppressed=true，反馈通道新增 0 条。",
                   "`evidence/raw/T04.json`：视觉低分转澄清或拒识。"],
         tests="T05：取消→迟到结果不恢复任务；测量输入结束到首次反馈与完成的时延（见 latency 表）。",
         issues="早期实现允许迟到 ack 覆盖 cancelled 状态；已改为终态不可翻转并加断言。",
         next="第7周接入按需图像；第9周组织首轮完整测试。"),
    dict(n=7, title="按需获取一张环境图像", hp="2/2",
         summary="只在请求或教学事件触发后取帧，记录输入时间、有效性与失败原因。",
         impl=["`server/src/domain/vision.js`：captureSnapshot()，生成带 request_id 的帧记录并落盘 `data/frames/*.svg`。",
               "`/api/vision/capture` 返回 record_id、captured_at、valid 与失败原因；采集中/成功/不可用分别反馈。",
               "帧图像为 SVG 示意（stub-v0）；接入摄像头时替换采集驱动，接口语义保持不变。"],
         evidence=["`data/frames/`：可打开的帧文件；`evidence/raw/T03.json` 记录输入 record_id。",
                   "`evidence/raw/T06.json`：来源缺失/陈旧对照。"],
         tests="按需触发取帧；无请求不取图；遮挡/不可用场景返回明确错误而非编造标签。",
         issues="取帧结果最初缺少图片有效性字段；已补 valid 判定与失败记录。",
         next="第8周把视觉结果解析成可理解反馈，并支持人工纠正。"),
    dict(n=8, title="把视觉推理结果变成可理解反馈", hp="1/3",
         summary="结构化解析标签/分数/模型版本，低分拒识、错误可纠正，保留原始输出。",
         impl=["`server/src/domain/vision.js`：infer() / correctVision()，score_type=stub_simulated，MODEL_VERSION 明确标注 stub-v0。",
               "`/api/vision/infer` 与 `/api/vision/correct`：纠正后原结论保留、状态置 corrected，不覆盖证据。",
               "`web/assets/app.js` 视觉卡片显示帧、标签、分数、模型/分数类型与置信区间提示。"],
         evidence=["`evidence/raw/T03.json`：取帧 → 推理 → 纠正闭环。",
                   "`evidence/raw/T04.json`：低分/异常结构输出被拒识或降级。"],
         tests="T03/T04：正常、低分、错误、未知四类样例对照。",
         issues="SVG 帧在无视觉证据时显示空白；已加入房间/人形示意与置信度纹理，便于课堂观察。",
         next="第9周由视觉事件触发主动询问，完成中期原型和首轮用户测试。"),
    dict(n=9, title="用视觉事件触发一次主动询问", hp="1/3（含1学时排错）",
         summary="视觉事件进入任务状态，带确认/忽略/冷却；完成中期原型与首轮完整任务测试。",
         impl=["`server/src/domain/context.js`：detectConflicts() 与主动询问条件；低置信度不自动执行动作。",
               "`/api/prefs` 与 `/api/reminder/trigger`：有限偏好、冷却与忽略；非法偏好项被拒绝。",
               "`web/index.html` 18 周任务页与测试证据页：中期原型可直接查看每周实现与原始记录。"],
         evidence=["`evidence/raw/T08.json`：提醒、忽略、纠正、恢复默认闭环。",
                   "`evidence/raw/T12.json`：系统侧状态理解验证。",
                   "`docs/user-tests/round1.md`：首轮同伴测试记录（样本与局限见文档）。"],
         tests="首轮 3—5 名自愿成年同伴：查询并解释状态、取消/纠正一次结果、经历失败并恢复。",
         issues="用户观察属于小样本同伴测试，不推断总体可用性；原话摘要与帮助次数如实记录。",
         next="第10周逐项增加来源与时间维度，区分观测和当前状态。"),
    dict(n=10, title="区分传感器观测与当前状态", hp="2/2",
         summary="异步观测按时间/有效性关联，明确未尝试、失败、成功、陈旧四种状态。",
         impl=["`server/src/domain/observation.js`：evaluateFreshness() / sensorStatus()，阈值 60s；failed 记录 usable=false。",
               "`/api/state` 的 L1_raw 与 L2_observation 分层展示最后一次有效时间，不把历史值写成当前成功。",
               "`board/main.py` 保留 captured_at 与 time_quality， unsynced 不伪造墙钟时间。"],
         evidence=["`evidence/raw/T06.json`：3 分钟前观测判为 stale；failed 不可用。",
                   "`evidence/raw/T07.json`：多源冲突与时钟未同步样例。"],
         tests="T06/T07：来源缺失、陈旧、失败、无解四类状态与用户提示对照。",
         issues="“无有效解”与“模块故障”易混淆；已在 UI 文案中固定为“本次无有效观测”，不做设备或人身判断。",
         next="第11周把多源证据组织成有限上下文并说明规则版本。"),
    dict(n=11, title="根据多源证据组织交互上下文", hp="1/3",
         summary="原始观测→派生状态→交互决策三层分离，解释已知事实与待确认项。",
         impl=["`server/src/domain/context.js`：snapshot() 输出 L1—L4 四层，RULES_VERSION 随配置记录。",
               "detectConflicts() 命中 value_jump / clock_unsynced / low_confidence_vision 时给出证据 record_id 与处理策略。",
               "`/api/chat` 的回答携带证据列表，冲突时以追问代替自动结论。"],
         evidence=["`evidence/raw/T07.json`：40→1200→60 lux 跳变与未同步时钟冲突。",
                   "`evidence/raw/T12.json`：4 条证据 record_id 可解释。"],
         tests="T07/T12：冲突输入不自动判定故障；用户能说出“最后有效信息”和“本次不足”。",
         issues="早期低置信度视觉只在页面提示，未进入冲突列表；已统一由 context 层输出。",
         next="第12周让用户纠错影响后续提醒，且可回退。"),
    dict(n=12, title="让用户纠错影响后续提醒", hp="1/3（课堂展示）",
         summary="确认/纠正/忽略/稍后/恢复默认的有限反馈规则，改变显式配置而非宣称在线学习。",
         impl=["`server/src/domain/context.js`：setPreference()/resetPreference() 管理短期偏好，带规则版本。",
               "`/api/prefs` 校验项白名单；`/api/corrections` 保留纠错前后结论。",
               "`server/src/domain/feedback.js`：冷却窗口与重复抑制，避免持续打扰。"],
         evidence=["`evidence/raw/T08.json`：偏好写入→上下文可见→恢复默认；非法偏好被拒绝。",
                   "`evidence/raw/T03.json`：视觉纠错保留原结论。"],
         tests="T08：修改前后重复提醒次数对照；T12：用户可完成纠正与恢复。",
         issues="偏好生效范围容易被误解为模型学习；文档与页面统一表述为“显式规则调整，可回退”。",
         next="第13周接入目标端推理与运行位置清单。"),
    dict(n=13, title="连接目标端推理与联网服务", hp="2/2",
         summary="列明设备端/近端/服务器运行位置，接入一条目标端本地推理接口并保留联网增强。",
         impl=["`/api/capabilities`：本地 4 项 / 联网 5 项能力表，available_offline 决定断网时按钮是否可用。",
               "`server/src/domain/vision.js`：VISION_ENDPOINT 可选；未配置时明确使用 stub-v0，不冒充真实模型。",
               "`board/main.py`：板端执行 read_sensors / set_led / beep / stop_all；目标端轻量分类接口由同期课程提供。"],
         evidence=["`evidence/raw/T09.json`：运行位置 device 的本地推理记录。",
                   "`/api/capabilities` 实时输出（页面能力清单）。"],
         tests="本地能力断网可用；联网能力不可用时明确提示；能力表与实际按钮状态一致。",
         issues="电脑仿真不能认定为微控制器端侧部署；报告单独列“待目标板复验”项。",
         next="第14周做断网/恢复与补传语义。"),
    dict(n=14, title="断网时明确告知，恢复后正确补传", hp="1/3",
         summary="本地缓存与远端接收分离：原始采集时间不改写，补传报告缺失区间。",
         impl=["`board/drivers/net.py`：OfflineQueue 保留 captured_at，队列满丢最旧并累计 dropped。",
               "`board-sim/device-agent.mjs`：setOnline(false) 进队列，恢复后 flushQueue() 以 delivery=backfill 补传。",
               "`/api/gaps`：扫描相邻观测间隔 >60s 的区间并标注是否由补传恢复。"],
         evidence=["`evidence/raw/T10.json`：离线缓存 9 条→补传 9 条，原时间保留，报告 1 段缺失。",
                   "`evidence/raw/T09.json`：断网时联网能力明确不可用。"],
         tests="T10：原始时间与补传时间分别记录；重复提醒不因补传激增。",
         issues="补传观测若被当成当前值会误导用户；服务端以 captured_at 计算数据年龄，补传自动显示为历史。",
         next="第15周处理重复、迟到与过期命令并做系统联调。"),
    dict(n=15, title="处理重复、迟到与过期任务", hp="1/3（含1学时修复）",
         summary="去重键、TTL、取消优先级：过期控制命令不再执行，历史观测仍可保留。",
         impl=["`server/src/domain/command.js`：dedupe_window_ms 幂等键、expires_at TTL、终态不可翻转。",
               "`board/main.py` execute() 执行前再次 is_expired()，过期命令直接回执 failed/expired_at_device。",
               "`/api/evidence` 汇总全部原始测试记录，页面“测试证据”页可直接查看。"],
         evidence=["`evidence/raw/T11.json`：重复合并、旧任务不覆盖新状态、TTL=300ms 命令过期。",
                   "`evidence/raw/T05.json`：迟到结果抑制。"],
         tests="T11/T05：重复、乱序、超时、服务不可用序列；联合回归模型、实体反馈与远端状态。",
         issues="“历史观测”和“过期控制”曾被混为一类；已在文档与状态机中分开处理。",
         next="第16周用同类任务做第二轮对照测试并量化指标。"),
    dict(n=16, title="用任务与运行数据检验体验", hp="2/2",
         summary="第二轮任务测试与第9周同类任务对照，原始记录、指标口径、问题归因完整保留。",
         impl=["`server/test/run-tests.mjs`：T01—T12 自动化，输出 `evidence/latest.json`、`evidence/raw/Txx.json` 与 `run-log.txt`。",
               "`/api/metrics` 与 `/api/latency`：任务成功率、首响/完成时延、反馈抑制等指标按原始记录计算。",
               "页面“测试证据”标签直接读取 evidence 目录，杜绝人工改写展示结果。"],
         evidence=["`evidence/latest.json`：12/12 PASS（run 20261211031136）。",
                   "`docs/user-tests/round2.md`：第二轮同伴记录模板与局限说明。"],
         tests="T01—T12 全量回归；同类任务前后对照；小样本只用于形成性改进。",
         issues="自动化记录中部分场景为设备代理仿真；报告逐项标注运行位置，不冒充真实板端。",
         next="第17周按证据选少量高优先项修复并做个人模块迁移。"),
    dict(n=17, title="完成改进与个人项目迁移", hp="1/3（含2学时排错）",
         summary="按证据做一处可回归的修改，把一个交互模块迁移到个人项目并给出贡献索引。",
         impl=["`docs/个人迁移贡献索引.md`：逐文件列出个人修改、来源与证据。",
               "`docs/问题归因与迭代记录.md`：问题—证据—修改—回归四列表。",
               "版本说明记录 v1.0→v1.4 的增量，便于抽检任一版本。"],
         evidence=["`evidence/run-*.json`：多次运行快照，可做前后对照。",
                   "`CHANGELOG.md`：按单元组织的六次增量提交说明。"],
         tests="核心用例回归 12/12；修改前后对照见问题归因文档。",
         issues="迁移模块须给出可运行依据；当前交付提供可复用模块与接口，实际个人项目落地需现场补验。",
         next="第18周现场验收与联合复盘。"),
    dict(n=18, title="现场验收与联合复盘", hp="0/4",
         summary="现场运行核心任务并抽测异常恢复，归档一套成果包与个人解释材料。",
         impl=["`README.md` 给出一键启动与验收路径：`node server/src/index.js` → 打开页面 → 运行 `npm test`。",
               "`docs/08-答辩讲稿与自评.md`：讲稿、演示顺序、可能被问到的问题与诚实边界。",
               "六单元增量提交与原始证据归档在同一仓库，避免只交视频或截图。"],
         evidence=["`screenshots/`：控制台、18周任务、测试证据、答辩页截图（桌面资料夹含副本）。",
                   "`evidence/raw/T01.json`—`T12.json`：12 份原始记录。"],
         tests="现场抽测 T01b 远程采集 + T05 取消/T11 异常之一；核对版本与运行位置。",
         issues="未接入真实板卡/真实模型/真实麦克风的项目必须在答辩中主动说明，不以仿真结果替代。",
         next="后续课程深化真实模型、长期上下文与 reliability；本仓库保留接口与问题清单。"),
]

for w in W:
    n = w["n"]
    txt = f"""# 第 {n} 周：{w['title']}

本周理论/实践学时：{w['hp']}。{w['summary']}

## 本周任务

- 依据 V2.1 授课计划第 {n} 周任务卡完成当周功能增量；
- 在同一持续演进工程中留下可运行代码、原始记录和个人修改说明；
- 当堂验证后再进入下一周，不把“智能体生成完成”当作设备完成。

## 实现与改动

{chr(10).join('- ' + x for x in w['impl'])}

## 证据位置

{chr(10).join('- ' + x for x in w['evidence'])}

## 测试记录

{w['tests']}

## 问题与修复

{w['issues']}

## 安全与边界

- 所有上行数据标注 `data_origin`（live / replay / synthetic）与 `time_quality`；
- 控制命令只作用于白名单教学设备，执行机构限幅且可长按人工中断；
- 本周凡涉及仿真/桩实现的部分，均不得表述为真实板端或真实模型结果。

## 下周衔接

{w['next']}
"""
    (OUT / f"w{n:02d}.md").write_text(txt, encoding="utf-8")

print(f"generated {len(W)} week docs -> {OUT}")
