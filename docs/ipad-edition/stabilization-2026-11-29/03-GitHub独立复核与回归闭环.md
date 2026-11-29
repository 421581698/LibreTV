# PR #99 — GitHub 独立复核、CI 缺陷闭环与封版矩阵（2026-11-29）

> 本报告为实际 GitHub API、Actions 作业日志与当前分支文件的复核记录。仅限 PR #99 `feature/libretv-ipad-edition-product`；不代表正式封版，不替代真机验收。

## 1. 基准与证据来源

- 复核前 HEAD：`9e0342591176ae7be0c8cdcef7950ba0faec77f7`；PR #99 为 open + Draft，base=`feature/libretv-ipad-edition-foundation`。
- 本轮测试修正提交：`f45c1b9d44ac6461f81a3580e34a14d5c67177d3`，仅修改 `scripts/ipad-phone-viewport-preview-smoke.mjs`。随后 d6167633 exact-SHA 八项 Actions 工作流均通过；其后每次提交仍需独立复验。
- 原始失败工作流：[`46229962038`](https://github.com/421581698/LibreTV/actions/runs/46229962038)，job `141243334963`，完成时间 2026-11-29 05:52 UTC。
- 成功的 exact-SHA 工作流（针对 9e034259）：[Verify](https://github.com/421581698/LibreTV/actions/runs/46229961997)、[Resource Playback](https://github.com/421581698/LibreTV/actions/runs/46229962000)、[HLS Browser](https://github.com/421581698/LibreTV/actions/runs/46229962057)、[HLS External](https://github.com/421581698/LibreTV/actions/runs/46229962035)、[Collector](https://github.com/421581698/LibreTV/actions/runs/46229962158)、[Redis](https://github.com/421581698/LibreTV/actions/runs/46229962059)、[Preview readiness](https://github.com/421581698/LibreTV/actions/runs/46229962175)。
- 9e034259 的 14 个 commit check runs：**11 success / 1 neutral / 2 failure**。此前“2 长流程仍运行”已过时。
- Workers Builds 独立 check 为 failure；此前台账已根据 Cloudflare 构建分钟配额核查归类为外部阻断，尚不计代码缺陷。以 Cloudflare 最新记录为最终依据。

## 2. 统一缺陷数据库增量

| ID | 等级 | 位置 / 复现 | 证据 | 根因判定 | 修复提交 | 闭环状态 |
| --- | --- | --- | --- | --- | --- | --- |
| PR99-CI-001 | P1（封版门禁） | 9e034259 Preview workflow → phone Chromium audit：354px light/dark PASS，随后 375px light 点击菜单后 `.ipad-nav__sidebar.is-open` 等待超过 10s | job 141243334963，`scripts/ipad-phone-viewport-preview-smoke.mjs:40` | 未定；交互实际故障与 hydration/布局竞争均待区分，不得推定纯测试误报 | f45c1b9d | **9c4c 以前的 d6167633 exact-SHA Preview 回归已通过**（354/375/390/430px × light/dark 8/8）；未独立证明生产环境根因，只关闭本次 CI 门禁；未掩盖失败 |
| PR99-CI-002 | 外部阻断 | Workers Builds: libretv 返回 failure | check 141243349938；既有台账记载 build minutes exhausted | 既有证据指向 Cloudflare 构建分钟配额；不能用其解释 PR99-CI-001 | 无 | 待配额恢复后复查，不擅改生产设置 |
| PR99-STACK-001 | 整合风险 | #100 / #114 均以 #99 为 base；其各自分支已经与 #99 HEAD diverged | GitHub compare API，详见 §3 | 上下游共改或重放的风险，未验证安全合并 | 无 | 封版整合前复核；不 cherry-pick、不改其他 PR |
| PR99-MERGE-001 | 平台状态冲突 | GitHub mergeable=false；base→head 比较 ahead=2870、behind=0 | GitHub PR / compare API | base 是 head 祖先，但 GitHub 的 dirty 标记不能仅据 behind=0 断言为缓存错误 | 无 | 待隔离、只读合并树验证；不 rebase、不改 base |
| PR99-EXT-001 | 外部验收前提 | 真实授权 CMS、TestSprite Project ID、iPad Safari、HDR/Dolby 硬件 | 本项目既有报告及 9e034259 TestSprite 步骤 | 缺少可复现前提 | 无 | NOT RUN；不得记作 PASS |

**记录约定：**仅将可复现、可归因的真实缺陷升级为 P0/P1；若仍不能判明根因，保留证据及待验证状态。每个修复必须含 SHA、失败前后证据、同一 SHA CI 结果；旧 SHA 的绿灯不得嫁接到新 SHA。

## 3. PR 堆叠影响审计

| PR | 状态与关系 | 与 #99 相关文件 | 结论 |
| --- | --- | --- | --- |
| [#100](https://github.com/421581698/LibreTV/pull/100) | Draft；base=`feature/libretv-ipad-edition-product`；compare ahead=3 / behind=2552 | `.github/workflows/deploy-ipad-edition-preview.yml`、`.github/workflows/ipad-edition-verify.yml` | **2 个 CI 文件**需要精确核对，不能仅依赖其 PR 描述的 CSS 清理来推断当前 diff |
| [#114](https://github.com/421581698/LibreTV/pull/114) | Draft；base 同 #99；compare ahead=59 / behind=2522 | `src/app/ipad-edition/watch/page.tsx`、`src/components/ipad-edition/IpadEditionWatchPlayer.tsx`、`src/components/player-shell.tsx`、`src/components/switch-source.tsx`、`src/lib/ipad-edition/player-interaction-contract.test.ts`、`src/lib/ipad-edition/player-route-contract.test.ts` | 播放交互/测试 **6 文件**待行为级核对；老分支的改动不能不经重放审计直接合入 |

GitHub `compare` 的 diverged/ahead/behind 是分支差异计数，**不等同**于会产生冲突或已经可无损合并。本轮未改 #100/#114。

## 4. 九模块 × 八阶段内部验收映射

`PASS` 仅代表列明证据的特定门禁；`PARTIAL` 表示有功能/测试但尚缺完整验收；`BLOCKED` 表示外部前提欠缺；`NOT RUN` 表示本轮未执行。

| 模块（暂按现有代码实际分区，非用户100条原文） | 已有证据 | 状态 | 下一门禁 |
| --- | --- | --- | --- |
| M1 导航/影院首页 | 8 组本地异常态布局、CI iPad 视觉审计 | PARTIAL | phone 375/390/430 交互稳定 + 授权数据首页 |
| M2 分类/搜索/数据身份 | 自动测试及历史审查 | PARTIAL | 带凭据的真实数据交互 |
| M3 详情/海报与元数据 | 图片渲染与布局既有审计 | PARTIAL | 真实海报源与 Retina 截图核对 |
| M4 选集、换源、续播、收藏 | core 模块审查及 HLS 浏览器 smoke | PARTIAL | 授权 CMS 完整交互与 iPad 实机 |
| M5 播放器控件/弹窗/字幕 | 相关测试及浏览器模拟交互 | PARTIAL | 真实源、Safari 旋转/弹窗/全屏 |
| M6 HEVC / HLS / AV1 分析 | exact-SHA Resource Playback / RPU 验证 PASS | PARTIAL | 完整授权影片、HLS 跨分片 RPU 和 AV1 帧级验证 |
| M7 Friday Glass / iPad 适配 | iPad 视觉审计 PASS；phone smoke FAIL | PARTIAL | 修复并通过 phone smoke、真实 Safari 适配 |
| M8 Collector / API / 安全 / Redis | exact-SHA Collector、Redis checks PASS | PARTIAL | 安全边界回归与外部数据授权 |
| M9 CI / Preview / TestSprite / 发布准备 | Preview deploy step PASS 但 workflow FAIL；TestSprite NOT RUN | PARTIAL | 最新 HEAD 全部门禁、配置 TestSprite、补设备证据 |

**八阶段：**P1 基线与数据库＝已登记；P2 核心播放链路＝审计进行；P3 UI/UX＝视觉审计进行；P4 Cinema / Dolby＝分析链路审计进行；P5 设备适配＝浏览器模拟部分进行、真机 BLOCKED；P6 安全/工程/PR 堆叠＝已发现问题待闭环；P7 自动化回归＝9e034259 有失败、f45c1b9 待新 CI；P8 最终真机及封版＝BLOCKED。

正式“100 项”逐条内容未提供；因此 **0/100 不代表未实现，100/100 也绝不宣称**。本矩阵不得与正式 100 项检查清单混为一谈。

## 5. 测试能力边界与接下来的安全工作

1. 最新 Preview Worker 部署步骤、iPad 视觉审计在失败的工作流中均为 PASS；最终 job FAIL 原因是后续 phone smoke，不能说 Preview 全链路通过。
2. Chromium HLS 播放/音频/Dolby 元数据解析 ≠ 真正的 iPad Safari、Dolby 原生解码、HDR 物理输出。相关项继续列 NOT VERIFIED。
3. 新脚本的等待是测试稳定性改进，**尚非已确认的 UI 根因修复**。新 CI 若再次失败，必须读截图和 `buttonExpanded/sidebarClass/shellOpen/layout` 诊断，修复组件实际根因。
4. Cloudflare 配额恢复前不无限重试。隔离 Preview、main、生产、任何合并操作均遵守原授权边界。
5. 真机、合法媒体、TestSprite 外部输入尚缺，但无需暂停其余可自主完成的回归与审计。

---
内容由 AI 根据上述 GitHub 实际记录编制；所有状态均绑定具体 SHA，不以该文档本身替代测试。


## 6. 同批次离线合并树、Dolby 专项与完整仓库备份（9c4c15ff）

本节是 **2026-11-29 06:41 UTC** GitHub Runner 的实际执行证据，审计 commit `9c4c15ffd2090ba9992691c81f25b09a9caa5c40`。新工作流：[PR99 Isolated Seal Audit and Full Backup](https://github.com/421581698/LibreTV/actions/runs/46234604353)。所有 Git 操作发生在 Actions 临时 checkout 中，未合并、未更新分支引用，也未部署生产。

### 合并树证明（独立于 GitHub mergeable 字段）

| 对象 | 真正执行的检查 | 结果 |
| --- | --- | --- |
| 基础分支 → PR #99 | `git merge-base --is-ancestor BASE HEAD` + `git merge-tree --write-tree BASE HEAD`，比较计算树与 HEAD 树 | **PASS**；两者均为 `6ffcc5b9cb5a15935e4f9d67151b9e85c8321560` |
| PR #100 → #99 | `git merge-tree --write-tree HEAD origin/feature/ipad-css-important-cleanup` | **CONFLICT**；`.github/workflows/deploy-ipad-edition-preview.yml`、`.github/workflows/ipad-edition-verify.yml` |
| PR #114 → #99 | `git merge-tree --write-tree HEAD origin/feature/ipad-player-interaction-fixes` | **CONFLICT**；`src/app/ipad-edition/watch/page.tsx`、`src/components/player-shell.tsx`、`src/components/switch-source.tsx` |

因此：#99 相对基础分支的 Git 合并树无冲突，**但不表示 GitHub 当前的 PR 合并权限/计算状态已恢复**；两个下游 PR 确有冲突，禁止无审计直接整体合入。#100 旧版 Preview 触发/门禁与现行六项 exact-SHA 门禁冲突；#114 的独立 `IpadEditionWatchPlayer` 架构与 #99 当前共享 `WatchPage` + `PlaybackEditionProvider` 架构不一致，**保留现行安全守卫，不 cherry-pick 老分支**。

### #114 行为回归与 Dolby 分层验收

- `edition-contracts.json`：9 个静态结构守卫 PASS（仅结构检查，**不等于行为或硬件等价证明**）。
- Node `extract-av1-rpu` + HEVC frame mapper：**22/22 通过**，包含 T.35/EMDF、RPU、MP4/IVF 时间戳及拒绝歧义路径。
- Vitest：**53 通过、1 跳过**（6 个测试文件），涵盖 HLS 帧时间轴、AV1 OBU、RPU Ed25519 证据、选集及播放状态。
- 上一完整 Preview `d6167633`：CMS 换源、公开 HLS 解码、控件和小屏浏览器交互成功。**真实授权 CMS 的剧集身份绑定、iPad Safari、HDR/Dolby 实际显示输出仍未验收。**
- HEVC / HLS / AV1 的解析、签名证据、时序证明分别记录；任何元数据 PASS 均不能证明 Dolby 原生解码、RPU 驱动动态渲染或 HDR 显示链路。

### 全量备份与校验

- Git full-history bundle（HEAD `9c4c15ff`）：`libretv-pr99-9c4c15ffd209-full-history.bundle`（9,479,671 B），`git bundle verify` **PASS**，SHA-256 `f0d3655a927c56cf915dd3175da03217db6ff3edb1c74d751a982c86695aa871`。
- Git HEAD tracked-source archive：`libretv-pr99-9c4c15ffd209-source.tar.gz`（1,844,796 B），SHA-256 `dd42065114d0d9291e29517cb8619fe693ba8ec80186c960816a1c25ca49abf8`。
- 两份备份连同合并树报告、测试日志、SHA256SUMS 均已由 GitHub Actions 上传为 [artifact 15299556471](https://github.com/421581698/LibreTV/actions/runs/46234604353/artifacts/15299556471)，保留 30 天。Git bundle 只包含仓库历史中的已追踪对象；不含 Runner 环境变量和私有部署凭据。

### 外部依赖明确保留，不影响其余任务

| 门禁 | 当前状态 | 无法据现有证据宣称的事情 |
| --- | --- | --- |
| TestSprite | **NOT RUN**，Preview 作业的 `TESTSPRITE_PROJECT_ID` 为空 | 不能用其脚本步骤绿色推断 TestSprite 通过 |
| 正式 CMS | **BLOCKED**：无用户授权源、凭据与确切 episode→asset 绑定实测 | 公开 HLS Smoke 不代表电影剧集合法授权或身份正确 |
| iPad Safari | **BLOCKED**：无真实 iPad Safari 操作证据 | Chromium 触摸模拟非真机 |
| HDR / Dolby Vision 硬件 | **BLOCKED**：无兼容硬件与显示链路证据 | RPU 解析和帧映射不能证明原生 HDR/DV 输出 |
| Cloudflare Workers Builds | **独立 external failure**：先前配额证据仍需配额恢复后的最新复核 | 不把全部 Actions 通过冒称所有第三方 Check 通过 |

本次文件更新会形成更新的分支 HEAD：**9c4c15ff 的证明和备份不会自动转移到更新 HEAD**；新提交必须让隔离审计与 CI 重新跑完才算完成新的封版基线。

---
本次新增证据归档由 AI 根据 GitHub Actions 可检查运行结果编制，任何未运行项目均不计 PASS。

## 7. 下游 #114 行为级修复：播放器快捷键焦点归属

只读代码审计发现：此前 `src/app/watch/page.tsx` 的 `Alt+ArrowLeft/ArrowRight` 快捷键处理器仅检查 `altKey` 和集数边界，**未检查弹窗、内容编辑框、已处理事件和重复按键**。操作视频控制面板或输入文本时可能误触发剧集跳转。此缺陷属于真实代码级缺口（无需虚构设备复现），记为 `PR99-UX-001`，P2；未取得真机复现证据，不升级为 P1。

- 最小修复：仅在 PR #99 现有共享 WatchPage 增加 `shouldHandleWatchEpisodeShortcut`，依据开关源面板、跳过面板、播放器面板、Cinema Panel、自动连播弹窗以及编辑元素焦点进行 fail-closed 键盘所有权检查。
- 回归测试：`src/lib/watch-episode-shortcuts.test.ts`，覆盖可用热键、Modal/Panel、Ctrl/Meta、repeat、defaultPrevented、输入框/编辑器/对话框。
- 不迁入 #114 的旧独立播放器，不改动 iPhone 专有控制器，不更改播放身份、资源绑定或存储业务规则。
- 修复验证：**本提交时状态为待新的 exact-SHA CI 运行，不得直接标记 PASS**；真机 Safari 键盘/触控仍单独验收。
