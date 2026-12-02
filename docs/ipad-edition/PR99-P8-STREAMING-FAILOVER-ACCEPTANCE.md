# PR #99 — P8 资源复用、原生预解码与故障接管验收

范围限定：`feature/libretv-ipad-edition-product`，Draft；不合并、不改 main、不部署生产。

## 已实现路径

- hls.js cache-first：临时启动缓冲和 CacheStorage/IndexedDB 字节一致性读；播放优先调度。
- 本地计数 `getCinemaCacheMetrics()`：命中、未命中、启动缓存与持久缓存拆分；不记录 URL、密钥或分片字节。
- 1 个原生静音备用解码器：只在已实际持续播放、已选备源、媒体身份及分片验证通过后启动。必须由 `requestVideoFrameCallback` 确认真实像素尺寸；不把清单/HTTP 探活当解码帧。
- 故障接管严格限制相同影片与剧集、来源授权、已验证媒体片段及手动固定画质；跨源无法证明自选/增强音效与音轨等价时转为手动选择。
- 接管复用已解码 `HTMLVideoElement`，保留播放位置、音量、静音、倍速；在首个新帧时记录耗时是否 ≤1000 ms、真实解码尺寸及上述控制状态。
- 所有备用媒体具有 45 秒到期回收；取消及资源更新终止待完成请求。自动失败时保留安全冷恢复。

## 测试与未完成外部证据

| 检查 | 已有机制 | 证据边界 |
| --- | --- | --- |
| 缓存命中率 | `cache-telemetry.test.ts` 与 Preview `__perf_audit` | 需记录真实命中分母，不能从测试构造百分比推定生产命中率 |
| 4 小时回收 | `startup-segment-cache.test.ts` 240 分钟加速时钟 | 模拟测试不等于设备 RSS/耗电/热量；`ipad-playback-soak.mjs` 是桌面 Chrome 的独立 FFmpeg 流 |
| 网络容灾 | `failover.test.ts`、`coordinator.test.ts` 与旧 HLS 503 烟测 | 尚需多 CMS 真实外网故障切换测量 |
| 原生预解码 | `decoded-standby.test.ts` 与 `ipad-decoded-failover-smoke.mjs` | 浏览器许可差异可能拒绝隐形预解码，必须退回冷恢复 |
| ≤1000ms | `handoff-evidence.test.ts` + Chrome 第一帧时间记录 | 仅实测 ≤1000ms 才可标记成功；不得把导航发起时间等同首帧 |
| 音质连续性 | 原声音量、静音、倍速与媒体帧检测，DSP/自选音轨不兼容则不自动换源 | Dolby/Atmos 实际输出与设备音轨一致性必须物理测试 |
| iPad Safari | 无法由 Chrome/CI 替代 | 仍需实体设备录屏、控制台、真实首帧时间与网络事件 |

第九阶段封版仍要求最新 CI 全绿和真实 iPad Safari 设备验收；绝不把单元或 Chrome 模拟声明成已通过真机验收。
