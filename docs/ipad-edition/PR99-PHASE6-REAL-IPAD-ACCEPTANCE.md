# PR #99 · 第六阶段：真实 iPad Safari 验收记录（待执行）

**状态：NOT TESTED — 本文件只是可执行验收协议，不是设备测试结果。**
分支：`feature/libretv-ipad-edition-product`。所有测试必须记录当时的完整 HEAD SHA，并只使用独立 Preview 与获准片源。不能以 Chromium 视口、合成 HLS、CI 绿色替代实体 iPad Safari。

## 设备 / 证据记录

- 时间与时区：待填写
- 完整 commit SHA：待填写
- iPad 型号、iPadOS / Safari 版本：待填写
- 独立 Preview 版本与部署工作流 run ID：待填写
- 网络类型与条件（Wi-Fi/蜂窝/丢包/带宽）：待填写
- 可合法测试的资源类型、媒体身份与集数：待填写（禁止公布私密 URL、Key、Cookies）
- 原始证据：Safari Web Inspector 脱敏日志、录屏/截图、系统 Instruments 的内存/热状态采样、时间戳 JSON：待填写

## 真机执行矩阵（每项须 PASS / FAIL / NOT TESTED）

| 项目 | 真实操作 | 必须采集的证据 | 结果 |
| --- | --- | --- | --- |
| 自动备用切源 | 两个已授权、确证同片同集且质量兼容的真实源；预热后中断当前源 | 中断时间、备用首解码帧时间、P50/P95、失败计数、是否串集 | NOT TESTED |
| 卡顿恢复 | 注入网络中断/503/慢速后恢复 | 退避次数、实际帧继续、无重复音轨/无限重试 | NOT TESTED |
| 断点续播 | 切源、关闭标签页、重进、切集后再返回 | 作品/集数身份、原始进度/恢复进度与偏差 | NOT TESTED |
| Dolby Vision / HDR | 有许可的完整 DV / HDR 真实影片及支持显示器 | 媒体元数据、设备型号、真实输出路径证据；无法核实时记 UNVERIFIED | NOT TESTED |
| Dolby Atmos | 许可 Atmos 影片及兼容输出设备 | 片源格式、连接链、系统/接收端真实输出指示；网页 codec 检测不算通过 | NOT TESTED |
| 空间音频 | 已实现并经许可的 DSP/HRTF 与兼容耳机 | 开/关 A/B、声道映射、音画同步、销毁后 AudioContext 数量 | NOT TESTED |
| 解码 | H.264 / HEVC / AV1 授权影片分别播放 | 实际解码帧、宽高、错误及能力降级 | NOT TESTED |
| 4K HDR 长播 | 完整授权片源长时间播放 | 每段采样：掉帧、卡顿、内存、温度、音画同步和设备异常 | NOT TESTED |
| 音轨字幕 | 切换合法音轨/字幕，再 seek/切源/重进 | 真实输出、偏移、语言/轨道状态保持 | NOT TESTED |
| 资源释放 | 多次切源、暂停、离开页面、返回 | 内存/网络/Canvas/GPU/AudioContext/监听器采样 | NOT TESTED |
| iPad 形态 | 竖屏、横屏、分屏、全屏、后台/回前台 | 截图、真实触控响应、无遮挡、播放控制与原布局一致 | NOT TESTED |
| 完整回归 | 原有页面及核心播放器功能 | 控件录屏、Safari 控制台摘要与已知问题列表 | NOT TESTED |

## 自动化与设备两层门禁

1. 每次 PR #99 更新后，必须重新核对同一 HEAD 的 TypeScript、ESLint、Vitest、build、HLS、Redis、资源播放、Scrapling、EdgeOne、备份及独立 Preview；Playwright JSON/截图应关联同一 SHA。
2. TestSprite CLI 必须真实产出 summary JSON 才计 PASS。当前 Preview 工作流由于凭据缺失且 `TESTSPRITE_PROJECT_ID` 为空，显示 `NOT RUN`，不得计为测试成功。只有仓库维护者在 GitHub Actions 中以安全方式配置所需 secret 与 repo variable 后才能运行，不得在 PR 或日志中暴露凭据。
3. 自动切源的 1000ms 只能在**备用已经就绪**、媒体身份严格一致、用户启用自动恢复时作为目标测量。未接通播放器真实切换调用、未取得真机故障至备用首解码帧时间之前均为 NOT IMPLEMENTED/NOT VERIFIED。
4. 真实 iPad 与物理 Dolby/Atmos 输出必须由有实际设备访问权的人员操作并上传脱敏证据；本仓库或 CI 不得自动把它们标记 PASS。

## 验收结论

**第六阶段未封版：**直到新增功能的真实实现、回归、TestSprite 和设备证据全部满足后，再由审核人填写 PASS 及证据链接。保持 Draft、不合并、不修改 main、不部署生产。