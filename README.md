# Ego Loop · 知觉闭环

**端云协同的即时交互原型**｜让每一次感知都有回响


《AI交互原型与用户体验设计》V2.1（18 周 / 72 学时）贯穿工程。一个仓库包含 **ESP32-S3 板端程序 + Node 零依赖 VPS 服务端 + Web 控制台 + 18 周证据 + T01—T12 原始测试记录**。

![控制台预览](screenshots/console.png)

## 快速开始

```bash
node server/src/index.js      # 打开 http://localhost:8787/
node board-sim/device-agent.mjs --once --duration 60 --interval 2500   # 设备代理（synthetic）
node scripts/host-agent.mjs --duration 30 --interval 3000              # 真实主机遥测（live/host）
node scripts/real-vision-demo.mjs                                      # 真实图像质量门控（imgstat-v1）
cd server && npm test          # T01—T12，写 evidence/
bash scripts/verify.sh         # 一条命令自检
```

不需要 `npm install`（Node ≥ 22.5，使用内置 `node:sqlite`）。详细部署见 [docs/01-部署与版本说明.md](docs/01-部署与版本说明.md)。

## 目录

| 路径 | 内容 |
|---|---|
| `board/` | ESP32-S3 MicroPython 固件与四个驱动（采集/按键/反馈/网络队列） |
| `board-sim/` | 与板端同状态机的设备代理，可模拟断网与补传 |
| `server/` | 零依赖 HTTP 服务、SQLite 持久化、六大领域模块与 T01—T12 测试 |
| `web/` | 深色科技风单页控制台：控制台 / 18 周任务 / 测试证据 / 交付文档 / 答辩自评 |
| `docs/` | 12 份交付文档（含真机联调、真实图像、迭代记录）、18 份周记录、两轮用户测试模板 |
| `evidence/` | `latest.json`、12 份原始用例记录、历史 run 快照与日志 |
| `screenshots/` | 五个标签页截图（桌面作业文件夹含副本） |
| `scripts/` | 重启、自检、主机遥测、真实图像演示、截屏与 18 周文档生成 |

## 核心能力

- **真实链路语义**：`request_id` 串起“受理→设备接收→执行→回执→新观测”；页面刷新只读已有记录。
- **异常与恢复**：取消优先、终态不可翻转、迟到结果抑制、TTL 过期、短窗口去重、离线队列与原时间补传、缺失区间报告。
- **多源状态**：观测/状态/上下文/决策四层分离；未尝试、失败、成功、陈旧分别表达；冲突保留最后有效信息并追问。
- **语言与视觉**：受限工具调用与结构化输出；视觉结果带模型版本、分数类型、纠错记录与低分拒识。
- **真实图像门控**：`imgstat-v1` 直接解码 PNG，按亮度/对比度/边缘/熵/遮挡块判定画面可用性；真实截图与遮挡对照已跑通（`evidence/real-vision.json`）。
- **真实主机遥测**：`host-agent` 读取本机 CPU/内存，`data_origin=live`、`run_location=host`，与板端数据分栏。
- **实体反馈**：LED/蜂鸣/振动 + 屏幕多通道，限幅与长按人工中断。
- **可核验**：测试脚本写原始 JSON，页面直接读取 evidence，不人工美化结果。

## 评分对应

| 评价项 | 权重 | 本仓库证据 |
|---|---|---|
| P1 基础闭环与语言/语音 | 20% | `w01`—`w06`、T01/T02/T04 |
| P2 视觉与多源交互 | 20% | `w07`—`w12`、T03/T06/T07/T08 |
| P3 协同联调与异常恢复 | 15% | `w13`—`w15`、T05/T09/T10/T11 |
| P4 测试、迭代与工程记录 | 15% | `evidence/`、T01—T12、`docs/07` |
| O1 最终可运行原型 | 15% | 本 README 快速开始、`screenshots/` |
| O2 验证报告与个人迁移 | 5% | `docs/03`、`docs/04` |
| C1 个人解释、修改与复盘 | 10% | `docs/08` 讲稿与自评 |

## 诚实边界

视觉有两条路径：`stub-v0` 链路验证与 `imgstat-v1` 真实图像质量门控（真实像素、启发式分数）；设备行为仍经电脑代理验证，实物烧录待补验；语音以浏览器授权能力与文字入口验证；用户测试为小样本模板。每一项都在接口与文档中显式标注，不以仿真结果冒充实物证据。详见 [docs/06-安全检查与能力边界.md](docs/06-安全检查与能力边界.md)。

## 进一步阅读

- 迭代记录与命名说明：`docs/12-迭代记录.md`
- 响应式预览：`screenshots/mobile.png`（820px 宽度下顶栏分两行、卡片两列）
- 真机接线、烧录与取证：`docs/10-真机联调与取证指南.md`
- 真实图像与主机遥测：`docs/11-真实图像与主机遥测说明.md`
- CI：`.github/workflows/ci.yml`，每次 push 自动跑 T01—T12 并上传 evidence。

## 版本与提交

六单元增量提交与后续增强记录见 [CHANGELOG.md](CHANGELOG.md) 和 [docs/12-迭代记录.md](docs/12-迭代记录.md)。署名：周兵（学号待填）。
