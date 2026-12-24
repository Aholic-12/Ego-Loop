# 18 周工作流

```text
课程任务卡 → 实现改动 → 可核对证据 → 测试记录 → 问题与修复 → 提交
```

## 文件

| 文件 | 内容 |
|---|---|
| `weeks.json` | 18 周逐周数据：主题、学时、任务、交付物、证据、测试、状态、提交 |
| `checklist.md` | 逐周勾选清单 |
| `traceability.md` | T01—T12 → 周次 → 证据追溯 |

页面与清单均读取 `weeks.json`；每周详细记录见 `docs/weeks/w01.md`—`w18.md`。

## 状态口径

| 状态 | 含义 |
|---|---|
| `done` | 已有可核对证据 |
| `partial` | 系统侧完成，实物或个人项待补 |
| `pending` | 待现场验收 |

`verify` 取值：`system` 脚本可复现 / `proxy` 设备代理 / `real` 真实像素或主机数据 / `pending` 待现场或外部接口。

## 复现

```bash
python scripts/gen-workflow.py     # 重建 weeks.json 与 checklist.md
bash scripts/verify.sh             # 环境 + 服务 + T01—T12 + 证据文件
cd server && npm test              # 只跑测试
```
