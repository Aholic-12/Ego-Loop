# T01—T12 追溯表

| 用例 | 情境 | 对应周次 | 原始记录 | 本次运行位置 | 备注 |
|---|---|---|---|---|---|
| T01 | 真实采集上行 / 远程重采 / 断电超时 | 1、2 | `evidence/raw/T01.json` | 服务端 + 设备代理 | 采集值三处对照；超时命令终态 expired |
| T02 | 真实语言与语音 | 4—6 | `evidence/raw/T02.json` | 浏览器 ASR/TTS + 服务端 | 未接麦克风时以文本模式验证同一链路 |
| T03 | 视觉结果与用户纠错 | 7—9 | `evidence/raw/T03.json` | 服务端 stub + 真实帧 | 原结论保留，状态 corrected |
| T04 | 低置信度 / 异常结构输出 | 4、8 | `evidence/raw/T04.json` | 服务端 | 越界动作不产生命令 |
| T05 | 取消与迟到结果 | 6、15 | `evidence/raw/T05.json` | 服务端 | 迟到 ack 写 suppressed_by_state |
| T06 | 来源缺失 / 观测陈旧 | 1、7、10 | `evidence/raw/T06.json` | 服务端 | 旧值不标为当前成功 |
| T07 | 多源冲突 / 无有效解 | 10、11 | `evidence/raw/T07.json` | 服务端 | 保留最后有效信息并说明不足 |
| T08 | 主动提醒与显式偏好 | 3、9、12 | `evidence/raw/T08.json` | 服务端 + 设备代理 | 重复触发被抑制 |
| T09 | 关闭外网 | 13、15 | `evidence/raw/T09.json` | 设备代理 | 本地能力可用，联网能力明确不可用 |
| T10 | 恢复补传 / 队列满 | 14、15 | `evidence/raw/T10.json` | 设备代理 | 原采集时间保留，报告缺失区间 |
| T11 | 重复 / 乱序 / 过期命令 | 2、15 | `evidence/raw/T11.json` | 服务端 + 设备代理 | TTL 命令未执行 |
| T12 | 用户理解与任务恢复 | 4、9、16 | `evidence/raw/T12.json` | 服务端 | 系统侧验证；真人记录见用户测试模板 |

汇总：`evidence/latest.json`（12/12 PASS）。真实图像门控另见 `evidence/real-vision.json`（6/6）。
