# 迭代数据与证据索引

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
