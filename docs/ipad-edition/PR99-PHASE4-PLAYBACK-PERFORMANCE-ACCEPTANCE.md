# PR #99 · P4 播放性能审计、优化与证据索引

开发批次：第四阶段 P4.1–P4.10。日期：2026-12-01。**唯一允许修改的分支：** `feature/libretv-ipad-edition-product`；PR #99 必须保持 Draft，禁止触碰 main / PR #100 / 生产。第三阶段已冻结影音面板不改动。

## 已证实的根因与具体修复（P4.1–P4.5）

1. **预加载任务排序与播放头错位（真实代码缺陷）**：旧 `VideoPrefetcher` 虽按播放头计算前后窗口，实际先从 `fromIdx`（可能是播放位置前 30s）顺序下载；高概率即将播放的分片被回看片段抢先。现在用 `buildPlaybackFirstPrefetchQueue` 优先 `当前播放头→后续→回看`，保持窗口内 exact-URL 去重和索引，不扩大缓存窗口；包含 seek、片尾、缺失时长、重复 URL 单测。
2. **500ms 恢复轮询（真实等待开销）**：旧 `setThrottled(false)` 不唤醒等待者，worker 每 500ms 轮询。现在改成 AbortSignal 可取消的等待集合；解除让路即时唤醒，停止/换源自动清理，测试确保暂停时不发请求、解除时立即推进、stop 时不泄漏 waiter。
3. **长会话缓存防抖索引无界（内存增长风险）**：`video-cache.ts` 的 `touchTimers` 随历史访问过的 URL 无限增长。现将内存 Map 控制在 2048 键，并保留 IndexedDB 元数据、LRU 与清空/分集删除规则；不重建缓存层。
4. **持久缓存取用安全（现有能力新增测试）**：`hls-loader-startup.test.ts` 新增验证：确切命中时不回源，并使用真实历史下载耗时构造 ABR stats；65ms 内无结果即走播放器网络，稍后读取完成不应重放或复制响应。此为行为保护，不把 mock 当作真实 CDN 命中数据。
5. **长播放循环验收缺陷**：原本测试页 `<video loop>` 会绕过 `ended` 事件，却用 `ended` 计数循环，造成长期测试 `loops=0` 的假阴性。现在显式自然结束后重新 `play()`，当测试不少于 1 分钟时必须真正完成至少一次片尾重新播放。
6. **忙碌时错误丢弃预取任务（实际高命中率阻碍）**：旧 worker 在调度器存在前台请求时直接 `continue`，导致整个队列可能在播放中立即消耗殆尽，缓存命中仍为零。现由原 `CinemaStreamingScheduler` 增加可取消、最长 2.5 秒的空闲槽等待；让实际播放优先，不占主网络槽。若稍后有空闲则重试当前分片，前台抢占的在途分片最多重试两次，旧源/seek abort 立即取消。新增真实调用链与超时/取消单测。

## 保留已验证机制（P4.2、P4.6–P4.8）

- P4.2：真正点击到首次解码帧由 `markIpadPlayClick` / `requestVideoFrameCallback` 观察；`<3s` 为目标不是保证。Preview 局部 firstFrameMs 是从采样开始到下一帧，不应冒充用户点击至首帧。
- P4.3/P4.4：已有详情页启动分片的 exact-URL、8 MiB/30s 上限、持久 CacheStorage/IndexedDB、内存中临时交接，预读需满足 URL 安全、网络策略、片源支持条件。Mux AES-128 的样本 0/4 命中不是明文片源预读必然失败的证明，不突破加密/版权限制。
- P4.5：`CinemaStreamingScheduler` 播放优先，预取并发上限 1、seek/source invalidation，播放请求可抢占在途预取。没有切换质量或自动授权访问其他媒体。
- P4.6：已有 HLS 503 重试、弱网小缓冲与指数退避同线路恢复；测试包含 HTTP 503 注入、帧继续解码、seek、暂停、网络抖动与无重大重复拉片。
- P4.7：备用源只可按媒体身份、集数、编号、排除列表进行验证，不以模糊标题或未经证实的换源承诺“无缝”。跨源实际切换仍可能有缓冲。
- P4.8：HLS 固定 4K/1080P/720P 使用手动选层；带宽不足时警告或暂停，不暗中降级。Safari 原生 HLS 无网页级固定档保证，必须禁用不可核实档位。保留既有 Dolby/AV 锁定 UI。

## P4.9 性能记录、CI、独立 Preview（不能虚构）

### 第三阶段短窗口参考（Preview Chrome，非 iPad Safari）

| 场景 | 观察窗首帧 | 卡顿 | 探针/命中 | 浏览器采样 |
|---|---:|---:|---:|---|
| Apple fMP4 | 270ms | 0 | 0 次，未知 | 1.809s，94 解码帧 |
| Mux AES-128 | 261ms | 1 次约 260.2ms | 4 次 / 0 命中 | 1.581s，39 帧 |
| Big Buck Bunny | 10ms | 0 | 0 次，未知 | 1.373s，85 帧 |

本阶段必须由相同媒体、同样指标及环境的独立 Preview 产出新 JSON 比较，不把不同时段公网波动、Chrome JS heap 估值、垃圾回收或局部下一帧观察当成端到端性能改善证明。真实 iPad Safari RSS、发热、长期播放及杜比输出仍另行真机验收。

### 自动化测试矩阵

- `LibreTV iPad Edition Verify`：TypeScript、ESLint、Vitest、构建及其他既有专项。
- `Resource Playback Verification`、HLS Browser / External Stream、Scrapling、Redis、EdgeOne、Seal Audit：保留精确 SHA 门禁。
- `PR99 iPad Playback Performance Soak`：本阶段 push 提交以 `[phase4-soak]` 标记触发真实 Chrome + FFmpeg 本地 HLS 的 0.5 / 30 / 60 / 120 分钟独立矩阵，JSON 归档含解码帧、第一帧、stall、503 重试、循环次数及 JS heap 估值；该媒体是合成 HLS，不是用户实际片源或 iPad 真机。后续正常 push 仅运行 0.5min，防止意外消耗 3.5 小时 Runner。
- 独立 Preview：真实公开 HLS 视频片段、CMS 切集、画质面板、控制与截图回归，下载 `ipad-edition-visual-audit` 工件核对。
- **TestSprite**：仅当 repo 变量 `TESTSPRITE_PROJECT_ID` 与有效 `TESTSPRITE_API_KEY` 已配置并真实执行，才能记 PASS；否则 `NOT RUN`，不可将 optional step success 记为平台验收通过。
- 仅 CI 精确 HEAD 检查成功才能声称相应验收通过；长时间矩阵未完成前始终 `PENDING`。**不得把设计实施或调度启动等同于性能指标已经达标**。

## P4.10 最终通过标准

必须逐项审核当前 HEAD Actions、JSON 工件和浏览器截图。首帧无明显回退、弱网继续解码、固定画质安全、缓存确实消除重复拉取、长期播放循环与内存增长检查均为门槛；不自行创造性能提升百分比。实体 iPad Safari 与 TestSprite 缺失则明确记录尚未通过，而非放宽门槛。保持 Draft，不合并、不动生产。
