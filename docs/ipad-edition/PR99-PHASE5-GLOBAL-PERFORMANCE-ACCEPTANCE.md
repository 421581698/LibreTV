# PR99 第五阶段 P5.1–P5.10 全局性能审计与验收

**范围**：仅在 `feature/libretv-ipad-edition-product` 原分支（PR #99，Draft）实现。不修改 main、PR #100、生产，不更改首页/详情/播放器的既有业务布局和用户已冻结的紧凑型影音面板，不以牺牲画质换速度。

## P5.1 当前源码证据（不是硬件计数器）

1. `IpadEditionHome` 先前在首屏首次挂载时同时启动 **9 个 React Query** 请求：1 个 featured、1 个剧集、2 个区域最新、4 个按片名补充、1 个 Bangumi 日历。这让英雄首屏与非首屏查询竞争浏览器连接、CPU JSON 处理及任务调度。
2. `SmartImage` 先前每张海报各注册一个 `(dynamic-range: high)` 媒体查询监听器，并每次 render 重新生成候选 URL 数组。这是随挂载卡片数线性增长的监听和计算成本。
3. iPad Shell 调用 `detectRenderCapabilities()` 时为能力探测创建 Canvas2D 和 WebGL 上下文，后者还执行 `WEBGL_lose_context`。但导航的 `LiquidGlassSurface` 已 `disableEngine`，属于首屏不必要的 GPU 探测。
4. Friday 原有 Canvas 边缘光拥有 15FPS/DPR1.25 限制、IntersectionObserver/visibilitychange 清理，但浏览器 bfcache 的 pagehide/pageshow 尚未主动停止恢复。

## P5.2–P5.8 已实施策略及安全性

- **首屏与后台任务优先级**：featured 保持立即启动；剧集与日历靠近视口时启动；最新上映及 4 个特定片名查询靠近新上映区域才发起。React Query 仍保留原 queryKey/staleTime/AbortSignal、数据去重、手动重试、真实源回退，不预加载未知媒体、不更改数据。缺少 IntersectionObserver 则走完整原始加载流程。
- **海报优化**：共享单例 HDR 媒体查询监听，在最后一张图卸载时解除；用 useMemo 缓存同参数候选 URL 列表，不改原 URL、HDR 优先规则、尺寸/方向检查或 SDR 回退；仅首屏明确 `loading=eager` 图标记高优先级，其他图片保留 `loading=lazy`。
- **Friday**：iPad Shell 仅做轻量 CSS 能力决策，不创建无用的 WebGL 探测上下文；具备自身真实能力的 Friday Native Optics 继续按照既有策略展示，pagehide 主动 stop、pageshow 按 visibility 恢复，卸载释放监听器与 Canvas。播放面板保护规则不动。
- **全局内存**：持续保留源切换取消、缓存 LRU、导航与监听释放；未强加全局内存清理影响用户的阅读/播放状态。
- **智能保护**：沿用浏览器省流/低运动/降低透明度、Friday 压力保护。不能从 JS 准确读取 iPad CPU/GPU 占用或系统真实低电量模式，不声称有这些传感器。

## P5.9–P5.10 验收标准与缺口

- 源码专项 Vitest 约束：首屏立即查询而非关键资源延迟；后排查询分段触发；图片 HDR 单例监听与卸载；前景图片 high fetch priority；导航不再探测 WebGL；pagehide/卸载正常释放。
- 完整 CI：TypeScript、ESLint、Vitest、生产构建、资源播放、HLS Chrome 和外部真实流、Redis、封版备份、Scrapling、EdgeOne，均必须与最终 SHA 一致。独立 Preview 应跑原有 CMS 切源、真实公开 HLS、iPad 横竖分屏视口/主题截图审计、音效与海报交互；所有失败必须真实修复。
- **性能数据不能虚构**：需在同环境/网络/设备下记录导航开始→首内容 LCP 或 hero 可见、关键请求数、首屏布局稳定性、图片重复请求、操作 INP/响应耗时、长任务/RAF FPS、JS heap（若可用）。真实 CPU/GPU 用 Safari Web Inspector / Instruments 或 iPad 真机性能工具；Chrome 模拟不能代表 iPad CPU/GPU/发热。
- TestSprite 必须有有效 Key 与 Project ID 且实际运行才计 PASS，否则明确 NOT RUN；云端浏览器不是实体 iPad Safari。监控数据缺失记为 `notMeasured` 而不是 0。
- 固定影音面板外观、电影资源身份、功能契约、用户画质选择与 Dolby/HDR 硬件声明不可变更。CI 全绿不等于用户真机验收或性能目标达成。

## P5.9 可复现实测方案

CI Preview 新增 `scripts/ipad-phase5-performance-preview.mjs`：启动真实 Chrome，导航 iPad 首页、滚动到最新上映、点搜索并返回，在相同 Preview 上收集 hero 可见时间、FCP/LCP（若支持）、long tasks、RAF 估算帧率、图片重复请求数、首屏前后公共数据请求次数与 JS heap 估计；JSON 存入现有 `ipad-edition-visual-audit` 工件。报告有缺失值则记 `metricsMissing`，不捏造硬件 GPU 或内存结果，也不上传带凭据的 URL。没有控制外部网络的前后 A/B 数据，故本结果仅证明新版页面表现而非提升百分比。

## P5.6–P5.8 追加防护

iPad 导航关闭无用 GPU 上下文探测，但不得因此把 Friday 的独立光学层误判成“不支持”，所以 Shell 不写全局 `data-render-displacement="disabled"`；保留已冻结材质和视觉层。Friday 压力观察在浏览器支持 longtask 时包括 WebKit 玻璃，不强行假设 Safari 支持这项 API；能力不足走既有能力降级。NativeOptics 的 pagehide 状态与 IntersectionObserver 共同判定，不允许隐藏页面被后来 observer 回调错误重启动画；恢复时遵循当前可见性。
