# 知觉闭环 · 期末考核作业

**《AI 交互原型与用户体验设计》V2.1**｜18 周 / 72 学时（理论 24 + 实践 48）｜周兵（学号待填）

这是一份期末考核作业，不是产品发布页。作业本体是一个可运行的端云协同交互原型：ESP32-S3 开发板采集环境数据并给出实体反馈，Node 零依赖服务端管理每一条指令的状态迁移，浏览器端把观测年龄、数据来源、命令阶段和反馈同时摊开。过程部分是 18 周逐周留痕的工作流档案。

![作业档案首页](screenshots/dossier-cover.png)

## 两个页面

| 地址 | 用途 |
|---|---|
| `/` | **作业档案**：封面、课程要求对照、18 周工作流、证据链、交付文档、自评与不足 |
| `/console.html` | **运行台**：真实交互原型，可现场点按钮、发语音、取帧、纠错、取消任务 |

档案页直接读取仓库文件：`workflow/weeks.json`（周次与状态）、`evidence/latest.json`（测试结果）、`docs/`（文档正文）。页面上出现的数字都来自这些文件，没有手工填写的“演示数据”。

## 快速开始

```bash
node server/src/index.js      # 打开 http://localhost:8787/ （档案页）与 /console.html （运行台）
node board-sim/device-agent.mjs --once --duration 60 --interval 2500   # 设备代理（synthetic）
node scripts/host-agent.mjs --duration 30 --interval 3000              # 真实主机遥测（live/host）
node scripts/real-vision-demo.mjs                                      # 真实图像质量门控（imgstat-v1）
cd server && npm test          # T01—T12，写 evidence/
bash scripts/verify.sh         # 一条命令自检
```

不需要 `npm install`（Node ≥ 22.5，使用内置 `node:sqlite`）。部署细节见 [docs/01-部署与版本说明.md](docs/01-部署与版本说明.md)。

## 迭代数据与证据（机器可读）

`iterations/` 是直接从仓库真实文件生成的**数据**，不是展示页。每条证据都有真实路径、sha256、字节数、修改时间和引用关系，`verify` 脚本会重算哈希并校验引用是否打不开：

| 文件 | 内容 |
|---|---|
| `iterations/iterations.json` | 9 轮阶段迭代 I0—I8：目标、改动、关联周次、提交、证据路径 |
| `iterations/issues.json` | 14 条「问题—证据—修改—回归」记录 |
| `iterations/commits.json` | 15 个真实提交：哈希、时间、主题、变更文件 |
| `iterations/evidence.json` | 100 条证据索引：哈希、来源标注、被谁引用、是否存在 |
| `iterations/tests.json` | 最近一次 T01—T12 汇总，自动从 `evidence/latest.json` 提取 |
| `iterations/ledger.md` | 上述数据渲染的可读账本 |
| `iterations/README.md` | 数据字典与核验方法 |

```bash
python scripts/gen-iteration-data.py      # 从 docs/07、docs/12、git log、evidence 重建
python scripts/verify-iteration-data.py   # 重算哈希，校验引用与提交
```

口径：`source=real-pixels` 是真实像素，`automated-run` 是脚本实跑，`screen-capture` 是截图，`template-unfilled` 是空模板；`/api/*` 标为 `api-endpoint`、`data/*` 标为 `runtime-artifact`，两者都不当文件证据。

## 18 周工作流

每周固定走同一条流水线，因此 18 周记录结构一致、可逐项抽查：

```text
课程任务卡 → 实现改动 → 可核对证据 → 测试记录 → 问题与修复 → 提交哈希
```

| 文件 | 作用 |
|---|---|
| [workflow/weeks.json](workflow/weeks.json) | 机器可读的 18 周工作流：主题、学时、任务、交付物、证据、测试、状态、提交 |
| [workflow/checklist.md](workflow/checklist.md) | 教师可快速勾选的清单（`[x]` 已完成 / `[~]` 待补验 / `[ ]` 待现场） |
| [workflow/traceability.md](workflow/traceability.md) | T01—T12 → 周次 → 证据 → 运行位置的追溯表 |
| [workflow/README.md](workflow/README.md) | 工作流定义、状态口径与复现命令 |

当前状态：**15 周已完成 · 2 周待补验（W13 目标端接口、W17 个人迁移） · 1 周待现场（W18 验收）**。页面与清单同步显示这三种状态，不把待补项写成通过。

档案页支持直接定位：`/?open=7` 展开第 7 周，`/#w07` 跳到第 7 周，`/#doc-01-部署与版本说明` 打开指定文档。

## 目录

| 路径 | 内容 |
|---|---|
| `web/` | 作业档案页（`index.html` + `dossier.css/js`）与运行台（`console.html` + `app.css/js`） |
| `workflow/` | 18 周工作流：`weeks.json`、`checklist.md`、`traceability.md` |
| `server/` | 零依赖 HTTP 服务、SQLite 持久化、六大领域模块与 T01—T12 测试 |
| `board/` | ESP32-S3 MicroPython 固件与四个驱动（采集/按键/反馈/网络队列） |
| `board-sim/` | 与板端同状态机的设备代理，可模拟断网与补传 |
| `docs/` | 12 份交付文档、18 份周记录（`docs/weeks/`）、两轮用户测试模板 |
| `evidence/` | `latest.json`、12 份原始用例记录、真实图像断言、历史 run 快照 |
| `screenshots/` | 档案页与运行台截图 |
| `scripts/` | 自检、主机遥测、真实图像演示、截屏、18 周工作流生成 |

## 作业做了什么

- **真实链路语义**：`request_id` 串起“受理→设备接收→执行→回执→新观测”；页面刷新只读已有记录，重新采集才有新记录。
- **异常与恢复**：取消优先、终态不可翻转、迟到结果抑制、TTL 过期、短窗口去重、离线队列与原时间补传、缺失区间报告。
- **多源状态**：观测 / 状态 / 上下文 / 决策四层分离；未尝试、失败、成功、陈旧分别表达；冲突保留最后有效信息并追问。
- **语言与视觉**：受限工具调用与结构化输出；视觉结果带模型版本、分数类型、纠错记录与低分拒识。
- **真实图像门控**：`imgstat-v1` 直接解码 PNG，按亮度/对比度/边缘/熵/遮挡块判定可用性；6 项断言全部通过（`evidence/real-vision.json`）。
- **真实主机遥测**：`host-agent` 读取本机 CPU/内存，`data_origin=live`、`run_location=host`，与板端数据分栏。
- **实体反馈**：LED / 蜂鸣 / 振动 + 屏幕多通道，带限幅与长按人工中断。
- **可核验**：测试脚本写原始 JSON，页面直接读取，不人工美化结果。

## 评分对应

| 评价项 | 权重 | 证据位置 |
|---|---|---|
| P1 基础闭环与语言/语音 | 20% | `w01`—`w06`、T01/T02/T04 |
| P2 视觉与多源交互 | 20% | `w07`—`w12`、T03/T06/T07/T08 |
| P3 协同联调与异常恢复 | 15% | `w13`—`w15`、T05/T09/T10/T11 |
| P4 测试、迭代与工程记录 | 15% | `evidence/`、T01—T12、`docs/07` |
| O1 最终可运行原型 | 15% | 快速开始、`screenshots/console.png` |
| O2 验证报告与个人迁移 | 5% | `docs/03`、`docs/04` |
| C1 个人解释、修改与复盘 | 10% | `docs/08` 讲稿与自评 |

综合自评 **82/100**，扣分集中在“真实世界取证”三项：板端实物未烧录、视觉走 stub 链路、用户测试为同伴小样本。详见档案页第 05 节与 [docs/08-答辩讲稿与自评.md](docs/08-答辩讲稿与自评.md)。

## 诚实边界

视觉有两条路径：`stub-v0` 链路验证与 `imgstat-v1` 真实图像质量门控（真实像素、启发式分数）；设备行为经电脑代理验证，实物烧录待补；语音以浏览器授权能力与文字入口验证；用户测试为小样本模板，未虚构人数与成功率。每一项都在接口、页面与文档中显式标注。详见 [docs/06-安全检查与能力边界.md](docs/06-安全检查与能力边界.md)。

## 进一步阅读

- 18 周工作流说明：[workflow/README.md](workflow/README.md)
- 迭代记录（I0—I8）与命名说明：[docs/12-迭代记录.md](docs/12-迭代记录.md)
- 真机接线、烧录与取证：[docs/10-真机联调与取证指南.md](docs/10-真机联调与取证指南.md)
- 真实图像与主机遥测：[docs/11-真实图像与主机遥测说明.md](docs/11-真实图像与主机遥测说明.md)
- CI：`.github/workflows/ci.yml`，每次 push 自动跑 T01—T12 并上传 evidence。

## 版本与提交

六单元增量提交与后续增强见 [CHANGELOG.md](CHANGELOG.md) 与 [docs/12-迭代记录.md](docs/12-迭代记录.md)。当前版本 v1.7.0。
