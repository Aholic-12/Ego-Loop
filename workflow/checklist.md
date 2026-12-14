# 18 周工作流清单

状态：`[x]` 已有可核对证据 · `[~]` 系统侧完成、实物/个人项待补 · `[ ]` 待现场验收。

| 周次 | 单元 | 主题 | 交付物 | 证据 | 测试 | 状态 |
|---|---|---|---|---|---|---|
| W01 | U1 | 构建开发板传感数据采集与Web展示系统 | `server/src/domain/observation.js`、`server/src/index.js` | `docs/weeks/w01.md`、`evidence/raw/T01.json` | T01、T06 | [x] |
| W02 | U1 | 实现Web远程采集指令与执行结果反馈 | `server/src/domain/command.js`、`board-sim/device-agent.mjs` | `docs/weeks/w02.md`、`evidence/raw/T01.json` | T01、T11 | [x] |
| W03 | U1 | 按键触发与物理反馈闭环 | `board/drivers/button.py`、`board/drivers/feedback.py` | `docs/weeks/w03.md`、`evidence/raw/T08.json` | T08 | [x] |
| W04 | U2 | 用自然语言查询与请求采集 | `server/src/domain/nlu.js`、`server/src/index.js` | `docs/weeks/w04.md`、`evidence/raw/T04.json` | T04、T12 | [x] |
| W05 | U2 | 接通按键说话与语音播报 | `web/console.html`、`web/assets/app.js` | `docs/weeks/w05.md`、`evidence/raw/T02.json` | T02 | [x] |
| W06 | U2 | 让语音任务可以澄清与停止 | `server/src/domain/context.js`、`server/src/domain/command.js` | `docs/weeks/w06.md`、`evidence/raw/T05.json` | T05、T04 | [x] |
| W07 | U3 | 按需获取一张环境图像 | `server/src/domain/vision.js`、`data/frames/` | `docs/weeks/w07.md`、`evidence/raw/T03.json` | T03、T06 | [x] |
| W08 | U3 | 把视觉推理结果变成可理解反馈 | `server/src/domain/vision.js`、`server/src/domain/image.js` | `docs/weeks/w08.md`、`evidence/raw/T03.json` | T03、T04 | [x] |
| W09 | U3 | 用视觉事件触发一次主动询问 | `server/src/domain/context.js`、`docs/user-tests/round1.md` | `docs/weeks/w09.md`、`evidence/raw/T08.json` | T08、T12 | [x] |
| W10 | U4 | 区分传感器观测与当前状态 | `server/src/domain/observation.js`、`server/src/domain/context.js` | `docs/weeks/w10.md`、`evidence/raw/T06.json` | T06、T07 | [x] |
| W11 | U4 | 根据多源证据组织交互上下文 | `server/src/domain/context.js`、`server/src/domain/metrics.js` | `docs/weeks/w11.md`、`evidence/raw/T07.json` | T07、T12 | [x] |
| W12 | U4 | 让用户纠错影响后续提醒 | `server/src/domain/context.js`、`server/src/domain/feedback.js` | `docs/weeks/w12.md`、`evidence/raw/T08.json` | T08、T03 | [x] |
| W13 | U5 | 连接目标端推理与联网服务 | `server/src/index.js`、`docs/06-安全检查与能力边界.md` | `docs/weeks/w13.md`、`evidence/raw/T09.json` | T09 | [~] |
| W14 | U5 | 断网时明确告知，恢复后正确补传 | `board/drivers/net.py`、`server/src/index.js` | `docs/weeks/w14.md`、`evidence/raw/T10.json` | T10、T09 | [x] |
| W15 | U5 | 处理重复、迟到与过期任务 | `server/src/domain/command.js`、`board/main.py` | `docs/weeks/w15.md`、`evidence/raw/T11.json` | T11、T05 | [x] |
| W16 | U6 | 用任务与运行数据检验体验 | `server/test/run-tests.mjs`、`evidence/latest.json` | `docs/weeks/w16.md`、`evidence/latest.json` | T01、T02、T03、T04、T05、T06、T07、T08、T09、T10、T11、T12 | [x] |
| W17 | U6 | 完成改进与个人项目迁移 | `docs/04-个人迁移贡献索引.md`、`docs/07-问题归因与迭代记录.md` | `docs/weeks/w17.md`、`docs/04-个人迁移贡献索引.md` | T05、T11 | [~] |
| W18 | U6 | 现场验收与联合复盘 | `README.md`、`docs/08-答辩讲稿与自评.md` | `docs/weeks/w18.md`、`screenshots/console.png` | T01、T05、T11 | [ ] |

## 逐周勾选

- [x] **W01 构建开发板传感数据采集与Web展示系统** — `docs/weeks/w01.md`
- [x] **W02 实现Web远程采集指令与执行结果反馈** — `docs/weeks/w02.md`
- [x] **W03 按键触发与物理反馈闭环** — `docs/weeks/w03.md`
- [x] **W04 用自然语言查询与请求采集** — `docs/weeks/w04.md`
- [x] **W05 接通按键说话与语音播报** — `docs/weeks/w05.md`
- [x] **W06 让语音任务可以澄清与停止** — `docs/weeks/w06.md`
- [x] **W07 按需获取一张环境图像** — `docs/weeks/w07.md`
- [x] **W08 把视觉推理结果变成可理解反馈** — `docs/weeks/w08.md`
- [x] **W09 用视觉事件触发一次主动询问** — `docs/weeks/w09.md`
- [x] **W10 区分传感器观测与当前状态** — `docs/weeks/w10.md`
- [x] **W11 根据多源证据组织交互上下文** — `docs/weeks/w11.md`
- [x] **W12 让用户纠错影响后续提醒** — `docs/weeks/w12.md`
- [~] **W13 连接目标端推理与联网服务** — `docs/weeks/w13.md`
- [x] **W14 断网时明确告知，恢复后正确补传** — `docs/weeks/w14.md`
- [x] **W15 处理重复、迟到与过期任务** — `docs/weeks/w15.md`
- [x] **W16 用任务与运行数据检验体验** — `docs/weeks/w16.md`
- [~] **W17 完成改进与个人项目迁移** — `docs/weeks/w17.md`
- [ ] **W18 现场验收与联合复盘** — `docs/weeks/w18.md`
