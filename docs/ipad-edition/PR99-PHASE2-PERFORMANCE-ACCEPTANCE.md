# PR #99 第二阶段｜性能基线、优化与验收记录

更新日期：2026-12-01。分支：feature/libretv-ipad-edition-product；PR #99 必须保持 Draft。

## 第一阶段确认基线

- GitHub Actions 在 0412c04e 精确提交的 9 项工作流全部 success，包括 Verify、真实 Chrome HLS、外部 HLS、资源验证、Redis 双进程取消、Scrapling、独立 Preview、EdgeOne 就绪与备份。
- 既有受控测试记录：HTTP 503 恢复场景首帧 99 ms、故障分片请求两次、解码 311 帧；ArtPlayer 预热交接首帧 42 ms。它们是不同测试场景的单次结果，不能当作统计 p50/p95 或 iPad Safari 性能。

## 第二阶段实质变更

1. `src/lib/video-prefetcher.ts`：预取被限速时，停止、取消、换源的 AbortSignal 立即唤醒等待任务并清理轮询计时器；保留原有播放优先策略。对应生命周期单元回归。
2. `src/core/playback/startup-segment-cache.ts`：启动缓存的 8 MiB 容量、30s TTL、一次性交接不变；重复替换精确 URL 的分片只保留一个过期定时器，clear/consume 清理已分配定时器。对应 100 次替换的压力单元测试。
3. `src/components/player-shell.tsx`：仅在 iPad watch 路由带 `__perf_audit=1` 时通过自定义事件发出布尔缓存命中信息，不记录媒体 URL、不持久化、不向用户增加诊断 UI。
4. `scripts/ipad-cinema-live-hls-playwright-smoke.mjs`：独立 Preview 真正播放三个公开 HLS 场景时，记录首帧（从监测开始到首个解码帧）、卡顿次数与次数/小时、缓存命中率（有 probe 才计算）、Chrome JS 堆初值/峰值/差值（有接口才记录），存放到 `artifacts/ipad-visual-audit/real-media/report.json` 的 `performanceBaseline`。
5. `scripts/ipad-playback-soak.mjs` 和 `.github/workflows/ipad-playback-performance.yml`：在 Chrome/MSE 上解码 FFmpeg 生成的 HLS，模拟一次分片 HTTP 503 与部分分片 250ms 延迟，断言继续解码、监控 stall、首帧与 JS 堆。分支 push 运行 0.5 分钟冒烟；手动 `workflow_dispatch` 设置 `full_soak=yes` 时运行真实墙钟 30/60/120 分钟矩阵，分别输出 JSON 工件。

## 性能指标定义与限制

| 指标 | 来源 | 注意事项 |
|---|---|---|
| 首帧 ms | requestVideoFrameCallback | 受控播放与 Preview 场景口径需分别标注，不等同于用户点击延迟 |
| 卡顿率 | 视频 waiting/playing 事件，stalls × 3600 / 测量时长秒 | 短片段折算到每小时仅供描述，不能与两小时试验直接比较 |
| 缓存命中率 | 实际 iPad hls.js loader onProbe(hit) | 没有探针时为 null，不允许将 null 写作 0；本地 soak 不使用应用缓存 |
| 内存 | Chrome performance.memory 的 JS heap 初值/峰值/终值 | 不含 GPU、解码器内存、iPad Safari 进程内存；API 不可用则为 null |
| 连续解码 | 真实 VideoFrame callback 累计数 | 不把模拟播放器时间推进当成真正视频解码 |

## TestSprite、Playwright 和完整 CI

- 既有独立 Preview 工作流包含页面级 Playwright、真实公开 HLS、几何与视觉审计，以及可选的 TestSprite CLI。
- TestSprite 需要 TESTSPRITE_API_KEY 和 TESTSPRITE_PROJECT_ID；工作流会生成 testsprite-status.txt 标明 PASSED、NOT RUN 或失败，不可将可选步骤存在视为已运行。
- TypeScript、ESLint、Vitest、生产构建、HLS Browser、HLS External、资源验证、Redis、Scrapling、Preview、EdgeOne 及备份仍以每个新 HEAD 的实际 CI 结论为准。

## 验收门槛

- 每次新 HEAD 必须收集全部 Actions 运行结果；不能继承旧 SHA 成绩。
- 0.5 分钟自动浏览器冒烟通过并附 JSON；30、60、120 分钟测试必须按实时时长运行，尚未运行时标记 PENDING。
- 独立 Preview 成功部署后才能使用该 HEAD 的页面级数据；Chrome 自动化不能替代实体 iPad Safari。
- 真机 iPad Safari 的长时间播放、后台恢复、分屏、画质保留、真实公网 CDN、内存/热量/耗电仍需要实体设备和有权使用的片源验证。
- 不更改已冻结的紧凑影音面板 UI，不合并 PR，不修改 main/PR #100，不部署生产。

## 结果

此文件是准确的验收契约，不预先宣告第二阶段成功。新提交的完整 CI、Preview 测试、TestSprite 可选状态和长时间专项运行结果以该提交的 Actions 日志及原始 JSON 工件为最终证据。