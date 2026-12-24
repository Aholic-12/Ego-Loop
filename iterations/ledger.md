# 迭代数据账本

由 `scripts/gen-iteration-data.py` 于 2026-12-24T06:02:36+00:00 从仓库真实文件生成。数字、哈希、提交均自动提取，不手工填写。

- 阶段迭代 **9** 轮（I0—I8）
- 具体问题 **14** 条（问题—证据—修改—回归）
- 真实提交 **16** 个
- 证据文件 **100** 个存在 / **0** 个缺失

## 阶段迭代

| 轮次 | 周次 | 目标 | 改动 | 证据数 | 共享证据的问题（弱关联） | 提交 |
|---|---|---|---|---:|---|---|
| I0 | 第 1—3 周 | 最小闭环 | 采集—VPS—Web、request_id 命令状态机、按键与实体反馈 | 2 | 2,7,11 | e8b3ecc |
| I1 | 第 4—6 周 | 语言与语音 | 受限工具、结构化输出、语音/文字双入口、澄清与取消 | 3 | 5,6,8 | 37c2404 |
| I2 | 第 7—9 周 | 视觉与主动询问 | 按需取帧、推理纠错、低分拒识、提醒冷却 | 2 | 2,11 | 7a6f3a2,ff20394,9bc1522 |
| I3 | 第 10—12 周 | 多源与上下文 | 四层数据、新鲜度、冲突检测、显式偏好与回退 | 3 | 1,4,10 | 7436d06 |
| I4 | 第 13—15 周 | 端云与异常 | 能力分层、离线队列、补传、去重/TTL/过期 | 3 | 7 | 83117ba |
| I5 | 第 16—18 周 | 测试与交付 | 12 项自动化、18 周文档、答辩材料、截图 | 13 | 3,12 | ad65571 |
| I6 | 2026-12-14 | 真实性增强 | `imgstat-v1` 真实图像质量门控、host 实时遥测、CI、自检脚本、真机指南 | 1 | 13 | ff20394,9bc1522 |
| I7 | 2026-12-14 | 品牌与视觉 | 更名 Ego Loop、控制台 V2 视觉层、快捷提问、网页上传真实图像 | 1 | 3 | ff20394,7a6f3a2 |
| I8 | 2026-12-14 | 作业化重排 | 新增作业档案页（纸张排版）、原控制台独立为运行台、`workflow/` 18 周工作流与 `/api/workflow` 接口 | 11 | — | 6ea454f |

## 问题—证据—修改—回归

| # | 分类 | 问题 | 修改 | 回归 | 证据（存在性） |
|---|---|---|---|---|---|
| 1 | 交互 | 来源未声明的观测被当成默认值，页面显示 `undefined`（`T06` 首轮） | `observation.js` 统一降级 synthetic 并写 `origin_not_declared`；前端空值兜底 | `evidence/raw/T06.json` PASS | evidence/raw/T06.json:OK / server/src/domain/observation.js:OK |
| 2 | 交互 | 蜂鸣配方把次数写进 message，页面出现无意义数字 | `feedback.js` 改为 `pattern` 字段，前端显示模式与次数 | `evidence/raw/T08.json` PASS | evidence/raw/T08.json:OK / server/src/domain/feedback.js:OK |
| 3 | 交互 | 视觉卡片在无视觉证据时只有标签，无法观察画面 | `vision.js` 生成带房间/人形示意与置信纹理的 SVG 帧 | 页面截图 `screenshots/console.png` | screenshots/console.png:OK / server/src/domain/vision.js:OK |
| 4 | 交互 | 传感矩阵没有采集节奏信息，陈旧数据不直观 | 前端加入迷你折线与“最后一次有效时间”，`app.js` 渲染数据年龄 | 页面截图，`T06` 通过 | evidence/raw/T06.json:OK / web/assets/app.js:OK |
| 5 | 模型 | 低置信度视觉一度只做页面提示，未进入冲突层 | `context.js` 增加 `low_confidence_vision` 冲突与处理策略 | `evidence/raw/T04.json` PASS | evidence/raw/T04.json:OK / server/src/domain/context.js:OK |
| 6 | 交互 | 迟到 ack 可覆盖 cancelled 状态 | `command.js` 设终态不可翻转，迟到写 `suppressed_by_state` | `evidence/raw/T05.json` PASS | evidence/raw/T05.json:OK / server/src/domain/command.js:OK |
| 7 | 端侧/测试 | 遗留排队命令干扰后续用例断言 | 测试脚本在关键用例前 `pollAll()`；服务端读取前 `sweepExpired()` | `evidence/raw/T01.json`、`T11.json` PASS | evidence/raw/T01.json:OK / evidence/raw/T11.json:OK |
| 8 | 模型/NLU | “拍一张图”未命中采集意图 | `nlu.js` 正则补充“张” | `evidence/raw/T02.json` PASS | evidence/raw/T02.json:OK / server/src/domain/nlu.js:OK |
| 9 | 端侧 | 设备侧过期判断引用不存在的 `ucalendar` 模块 | `board/main.py` 改用 `time.mktime` 比较 UTC 时间 | 板端静态检查通过，实物待补验 | board/main.py:OK |
| 10 | 交互 | GNSS 无解与模块故障表述易混淆 | 文案固定为“本次无有效观测”，不推断故障或风险 | `evidence/raw/T07.json` PASS | evidence/raw/T07.json:OK |
| 11 | 交互 | 用户偏好生效被误解为在线学习 | 文档与页面统一为“显式规则调整，可回退”，并记录规则版本 | `evidence/raw/T08.json` PASS | evidence/raw/T08.json:OK |
| 12 | 测试 | 自动化场景混入仿真数据，容易被误读为实物证据 | 每个用例记录 `run_location`，报告列出诚实边界 | `evidence/latest.json` | evidence/latest.json:OK |
| 13 | 模型/交互 | 深色 UI 暗像素多，早期遮挡规则会把正常页面误判为遮挡 | `image.js` 改为“暗像素 + 低边缘 + 低熵”联合判定，并加入暗块比例 | `evidence/real-vision.json` 6/6 PASS | evidence/real-vision.json:OK / server/src/domain/image.js:OK |
| 14 | 交互 | 质量分对遮挡图仍有 0.387，看起来像可用 | 对 occluded/too_dark 降权 0.55，overexposed/low_detail 降权 0.75 | 遮挡 0.256 vs 可用 0.570 | — |

## 测试记录

- run_id：`20261214020932`
- 结果：12/12，耗时 5432 ms
- 用例：T01, T02, T03, T04, T05, T06, T07, T08, T09, T10, T11, T12

## 证据完整性

所有被引用的证据文件均可在仓库中打开，并已记录 sha256 与字节数。
