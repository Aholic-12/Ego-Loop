# Ego-Loop · 期末作业

《AI 交互原型与用户体验设计》V2.1 · 18 周 / 72 学时
郑镰凯 · 2023400176

ESP32-S3 开发板 + Node 零依赖服务端 + Web 页面，实现「感知—决策—反馈」闭环。

## 运行

```bash
node server/src/index.js      # http://localhost:8787/ 作业档案，/console.html 运行台
cd server && npm test         # T01—T12，写 evidence/
bash scripts/verify.sh        # 一键自检
```

Node ≥ 22.5，无需 npm install。

## 工作流程（18 周）

```text
课程任务卡 → 实现改动 → 可核对证据 → 测试记录 → 问题与修复 → 提交
```

| 文件 | 内容 |
|---|---|
| `workflow/weeks.json` | 18 周逐周数据与状态（15 已完成 / 2 待补验 / 1 待现场） |
| `workflow/checklist.md` | 逐周勾选清单 |
| `workflow/traceability.md` | T01—T12 → 周次 → 证据追溯 |
| `docs/weeks/w01.md`—`w18.md` | 每周详细记录 |

## 迭代记录

| 文件 | 内容 |
|---|---|
| `iterations/ledger.md` | 迭代账本（I0—I8、14 条问题—证据—修改—回归） |
| `iterations/iterations.json` · `issues.json` · `commits.json` · `evidence.json` | 机器可读数据，含证据 sha256 |
| `docs/12-迭代记录.md` · `CHANGELOG.md` | 版本与提交索引 |
| `evidence/` | T01—T12 原始记录、真实图像断言 |

```bash
python scripts/gen-iteration-data.py      # 从 docs/07、docs/12、git log、evidence 重建
python scripts/verify-iteration-data.py   # 重算哈希，校验引用与提交
```

## 目录

| 路径 | 内容 |
|---|---|
| `web/` | 作业档案页与运行台 |
| `workflow/` | 18 周工作流 |
| `iterations/` | 迭代数据与证据索引 |
| `server/` | 服务端与 T01—T12 测试 |
| `board/` · `board-sim/` | ESP32-S3 固件与设备代理 |
| `docs/` | 交付文档、周记录、用户测试模板 |
| `evidence/` · `screenshots/` | 原始记录与截图 |
| `scripts/` | 生成、自检与取证脚本 |

## 诚实边界

视觉为 stub 链路 + 真实图像质量门控；设备由电脑代理验证，板端实物待补；用户测试为空模板。证据按来源标注，不以仿真冒充实物，见 `docs/06-安全检查与能力边界.md`。
