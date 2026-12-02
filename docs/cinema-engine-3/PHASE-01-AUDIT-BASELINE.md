# TV九九 · Cinema Engine 3.0 — V3.0.1 源码审计与开发基线

审计日期：2026-11-30。项目仓库：`421581698/LibreTV`。唯一目标为 PR #99、分支 `feature/libretv-ipad-edition-product`，审计起点 `b136e032f0738cbe79a4bbdb41191602b8908780`。PR 保持 Draft，base 为 `feature/libretv-ipad-edition-foundation`。不新建分支/PR、不改 main、不合并、不生产部署、不擅自部署 Preview。

## 审计范围及证据分级

本次按真实 GitHub HEAD 对项目结构、直接关联的关键源文件、现有归档与 CI 状态进行静态审计；**不是 1021 项树成员逐文件审核，不是实测播放、不是真机验收**。结论按「源码确认、仓库文档记载、需动态验证」区分。此文件不是 V3.0.1 完整验收通过声明。

- 代码树：1021 个 tree entries，`truncated=false`。现有实现已涉及 Cinema V4/V5、Dolby/HLS 安全资产、启动预热、动态缓冲、Friday、字幕及恢复控制。不能按空白项目重建。
- PR：#99 当前 open / Draft，HEAD `b136e032`，GitHub 记录 `mergeable=false`；这是 PR metadata，而非本阶段代码测试结果。
- 对起点 HEAD 的 GitHub Actions 八个任务均为 completed/success：iPad Edition Verify、HLS External Stream Smoke、HLS Browser Playback Smoke、Resource Playback Verification、Scrapling Collector、Redis Two-Process Cancellation、PR99 Isolated Seal Audit and Full Backup、EdgeOne readiness。此前成功记录不适用于后续提交，任何新提交须重新核实 exact HEAD。
- `package.json`：Next 15/React 19，ArtPlayer `^5.2.3`，hls.js `^1.5.17`，mpegts.js `^1.8.2`，mux.js `^6.3.0`，liquid-glass-react `1.1.1`，Vitest 等。依赖实际 lockfile 与许可证需在本地审计，不能仅凭 package.json 宣称供应链通过。

## 实际源码映射（保留现有架构）

| 系统 | 证据位置 | 观察与下一步 |
| --- | --- | --- |
| iPad watch route | `src/app/ipad-edition/watch/page.tsx` | 使用 `PlaybackEditionProvider edition="cinema-v4"` 包装共享 `src/app/watch/page.tsx`；不能无视共享路径的其他设备副作用 |
| 播放壳 | `src/components/player-shell.tsx` | 超过 2800 行，现有 ArtPlayer/hls.js、质量、Dolby、音轨、字幕、缓存、恢复等耦合；先建契约测试再抽离 |
| iPad 操作栏 | `src/components/ipad-edition/CinemaPlaybackActions.tsx` | 实有倍速、锁定、选集、音频字幕、画质、播放源、诊断、全屏；与冻结 UI 不一致 |
| 顶部投屏 | `src/app/watch/page.tsx` | 现有视频 `webkitShowPlaybackTargetPicker()`、`remote.prompt()` 和不支持提示；先保留原生 AirPlay / Remote Playback 能力 |
| 画质判定 | `src/lib/player-quality.ts` | `QualityPreference` 仅 `auto`/`1080`/`4k`；4K 不存在时会选择 <=2160p 的低档，并提示“最高可用档位”，不是严格的固定 4K 锁定 |
| HLS 手动选择 | `src/components/player-shell.tsx` | `applyHlsQualityPreference` 对可验证档位设置 `hls.currentLevel`，不可验证时仍可回退自适应；需结合浏览器原生 HLS 验证真实锁定能力 |
| 自动恢复策略 | `src/lib/playback-auto-policy.ts` | `PHASE1_AUTO_RECOVERY_POLICY` 禁止自动换源、自动 retry、自动 media recovery、策略降画质；不能未经设计批准直接打开开关 |
| 恢复判定 | `src/lib/playback-recovery.ts` | 有 bounded retries 与恢复决策，但必须核实调用端现行 policy 许可，不能把策略存在当成真实恢复成功 |
| HLS 缓存 | `src/lib/hls-loader.ts` | cache-first + iPad 预热分片 + BYTERANGE 排除，禁止直接替换造成其他设备回归 |
| iPad 预热与预算 | `src/core/playback/startup-channel-manager.ts` | 含 AbortController、安全 URL 预检、限字节读取，按网络条件提供 10/16/30 秒 maxBufferLength，需校准而非套用固定 120 秒 |
| Dolby 解析 | `src/lib/dolby/**`、`src/lib/dolby-vision/**` | 存在解析与实验路径；元数据/签名/模拟不等于 Dolby Vision/Atmos 设备输出 |
| UI CSS | `src/app/ipad-edition/ipad-edition.css`、`cinema-v4.css` | 大量已有样式，不能直接覆盖 |
| 旧分支冲突 | `docs/ipad-edition/PR99-2026-11-29-ACCEPTANCE-GAPS.md` | #100、#114 历史分支有冲突风险；禁止盲合并，相关能力只在 #99 当前树核对 |

## 已确定的不一致 / 待修复缺陷

1. **严格画质锁定缺口（源码确认）**：`resolveQualitySelection` 的 “4k” 语义是最高档优先，不是只能 4K；当无 4K 时默认选择较低画质。正式方案应当在缺少精确规格时明确不可用并提示，不允许无声降级；原生 HLS 不能控制则不显示虚假锁定。
2. **操作栏不符合已确认设计（源码确认）**：当前 iPad 功能栏仍有独立“播放源”“诊断”和“选集”；新设计仅将线路迁入右上角 `...` 的“线路 / 播放设置”，诊断从前台移除，选集能力需保留但入口归属要做回归保护。
3. **投屏尚非多协议统一发现（源码确认范围）**：顶部使用 AirPlay/Remote Playback 原生能力；没有在已审文件中证明 DLNA SSDP 搜索和 Google Cast 的可运行设备发现。禁止以演员阵容组件 `IpadCinemaCastRow` 当投屏。
4. **播放模式名称映射**：当前代码为 `cinema-v4` / V5.1，Cinema Engine 3.0 是规划名，不得将已有 V4/V5 代码强制降级或批量重命名。
5. **真实验收阻塞（历史仓库报告）**：`PR99-2026-11-29-ACCEPTANCE-GAPS.md` 标记 TestSprite 未运行/配置缺失、真实授权 CMS 流和物理 iPad Safari 证据缺失。应按最新 HEAD 重新验证；当前不宣称这些已完成。

## Phase 01 十项任务状态

| 任务 | 当前状态 |
| --- | --- |
| 01 项目/分支/HEAD/Preview | PR/分支/HEAD 已查，Preview 部署和 exact-SHA 浏览器行为未实测 |
| 02 完整源码审计 | 关键路径和树清单已审；全量文件、调用图和逐项审计未完 |
| 03 现有功能基线测试 | GitHub Actions 起点 8/8 成功；真媒/真机性能测量未完 |
| 04 开源方案复核 | 现有依赖已核查；外部维护/许可证/兼容性逐项复核未完 |
| 05 UI与动画冻结 | 已确认条款已写入 `CONFIRMED-UI-AND-CAST-CONTRACT.md`；原始逐帧设计资产仍需校对 |
| 06 投屏专项审计 | 已确认原生入口；DLNA/Google Cast 技术验证未完 |
| 07 底层架构映射 | 初始映射已建立；每个模块的保留/重构/新增判定未完 |
| 08 风险与兼容性 | 已知限制登记；需要实际设备测量 |
| 09 测试体系 | 既有 CI 和测试入口已确认；TestSprite 及物理设备待验证 |
| 10 开发清单冻结 | `PHASE-01-TEST-AND-IMPLEMENTATION-GATES.md` 给出初始合约和门禁；完整审计通过前不得关闭阶段 |

## 必须保护

保留 episode/source exact identity、SSRF 防护、已登记 Dolby 可信资产、安全预热限流、现有 ArtPlayer/HLS 回退及 iPad 用户交互；不重写其他页面。禁止跨来源自动切换、手动画质自动降级、未证实的 Dolby 或投屏兼容性标签。任何播放行为重构应有源码差异、可重复测试和恢复方案。

## 结论

本阶段已经完成**有证据的初步静态审计及开发合同落盘**。尚未完成 V3.0.1 的全量 47 项源码审核、所有 15 项交付成果、物理设备/真实媒体/动态卡顿性能的验收。当前不得宣称 Cinema Engine 3.0 已开发完成，也不得进入无门禁的全量重写。


## 2026-11-30 — exact-HEAD independently rechecked audit addendum

### Identity, immutable checkpoint, and observed results
- Connected GitHub account: `421581698`; repository `421581698/LibreTV`. PR [#99](https://github.com/421581698/LibreTV/pull/99) is **open / Draft / unmerged**. Base `feature/libretv-ipad-edition-foundation`, head `feature/libretv-ipad-edition-product`.
- Audit checkpoint: `796c7a8b174f206eaf06d81909574e47f06787a1` (2026-11-29 17:26 UTC). Tree GET returned `truncated=false`, **1,025 entries / 869 blobs**. These replace older tree/head counts only for this exact checkpoint.
- Exact SHA Actions list: **8 workflow runs completed/success**: iPad Verify, Resource Playback Verification, HLS Browser Playback Smoke, HLS External Stream Smoke, Scrapling Collector, Real Redis Two-Process Cancellation, EdgeOne preview readiness, and isolated iPad Preview. Workflow green status does **not** certify iPad Safari, authorized full media, HDR/Dolby hardware output, or TestSprite.
- Exact SHA commit check-runs: **14** checks = **12 success + 1 neutral + 1 failure**. Failing check: **Cloudflare Workers Builds: libretv**; do not write “all CI green.” Neutral check: Netlify Pages changed. Separate Netlify deploy-preview combined status reports success; it does not erase the failed Workers check.
- GitHub PR metadata `mergeable=false` and Draft; do not infer cause or attempt to merge. No source or deploy writes during this addendum other than its documentation commit.

### Verified code-level discrepancies and guarded behaviors
1. `src/lib/player-quality.ts`, `resolveQualitySelection`: type `QualityPreference = 'auto' | '1080' | '4k'`; `4k` selects the best available level <=2160p and may select a lower resolution while notifying the user. With missing levels it falls back to player auto. This **does not implement user-required strict 4K / 1080P quality lock**; distinguish a max-resolution preference from exact-rendition lock. `src/components/player-shell.tsx` `applyHlsQualityPreference` assigns `hls.currentLevel` when metadata is available, but unknown cases still cannot claim actual output locked.
2. `src/components/ipad-edition/CinemaPlaybackActions.tsx`: iPad toolbar still exposes `选集`, `播放源`, `诊断` and lock in the toolbar. User-confirmed final UI moves source into top-right ellipsis (only 线路 / 播放设置), removes diagnosis from frontstage, moves lock left. **Retain underlying episode selection and diagnostics instrumentation**.
3. `src/app/ipad-edition/watch/page.tsx` wraps shared `src/app/watch/page.tsx` with `PlaybackEditionProvider edition="cinema-v4"`. `src/components/player-shell.tsx` is a shared, large (~2,847 lines) player. All future iPad-only changes need explicit edition gates + classic/iPhone regression.
4. `src/lib/playback-auto-policy.ts` declares `PHASE1_AUTO_RECOVERY_POLICY` with automatic source switching, retry, media recovery and quality downgrade disabled. **But** `src/core/playback/recovery.ts` contains `useAutomaticIpadPlaybackRecovery`, performing identity-checked, bounded cross-provider navigation when enabled by `src/app/watch/page.tsx`. These are distinct paths, so do not conclude the global playback experience never auto-switches. User's new “manual-only cross-line selection” contract requires resolving and testing this product-policy conflict before altering behavior.
5. `src/lib/hls-loader.ts` implements cache-first fragment loading and bounded iPad startup handoff with BYTERANGE exclusions; `src/core/playback/startup-channel-manager.ts` returns conditional 10 / 16 / 30 second `maxBufferLength` and bounded `maxBufferSize`. Existing implementation must be measured and preserved, not replaced blindly with 60–120s targets.
6. AirPlay / Remote Playback review must use `src/app/watch/page.tsx` and its actual media element selectors. `src/components/ipad-edition/IpadCinemaCastRow.tsx` is an **actor/credits cast row** and **not** a TV casting implementation. No verified DLNA SSDP discovery or Google Cast implementation was demonstrated in the reviewed playback files.

### Updated V3.0.1 acceptance: not passed
- **PASS (static, point-in-time)**: repository/PR/branch identification, exact SHA tree, selective source-to-contract comparison, existing docs read, eight exact-SHA GitHub Actions results collected, commit checks inspected.
- **BLOCKED / NOT EXECUTED**: full 47-item per-path audit with actual line evidence; full original 32-chapter/26-subtask textual reconciliation; causal rebuffer/first-frame/1080P/4K measurements; TestSprite; authorized CMS full-length stream; physical iPad Safari; HDR/Dolby output; real AirPlay/DLNA/Google Cast device testing; native Safari fixed-quality assurance; full dependency-license/security audit.
- **FAILED external check on exact SHA**: Workers Builds: libretv (cause not established by this addendum).
- **UNRESOLVED product design**: casting panel final visual treatment (compact floating panel vs right gradient) was proposed but not explicitly approved. Do not freeze a new design on behalf of the user.

### Stage decision
V3.0.1 = **PARTIAL / BLOCKED (NOT ACCEPTED)**. V3.0.2 must **not** claim V3.0.1 completed or replace existing player architecture without the contract and evidence gates. Do not merge, update main, create new branch/PR, or deploy production.
