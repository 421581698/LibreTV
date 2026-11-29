# PR #99 — GitHub 独立复核、CI 缺陷闭环与封版矩阵（2026-11-29）

> 本报告为实际 GitHub API、Actions 作业日志与当前分支文件的复核记录。仅限 PR #99 `feature/libretv-ipad-edition-product`；不代表正式封版，不替代真机验收。

## 1. 基准与证据来源

- 复核前 HEAD：`9e0342591176ae7be0c8cdcef7950ba0faec77f7`；PR #99 为 open + Draft，base=`feature/libretv-ipad-edition-foundation`。
- 本轮测试修正提交：`f45c1b9d44ac6461f81a3580e34a14d5c67177d3`，仅修改 `scripts/ipad-phone-viewport-preview-smoke.mjs`。修正后完整 CI 需以新 HEAD 结果重新验收。
- 原始失败工作流：[`46229962038`](https://github.com/421581698/LibreTV/actions/runs/46229962038)，job `141243334963`，完成时间 2026-11-29 05:52 UTC。
- 成功的 exact-SHA 工作流（针对 9e034259）：[Verify](https://github.com/421581698/LibreTV/actions/runs/46229961997)、[Resource Playback](https://github.com/421581698/LibreTV/actions/runs/46229962000)、[HLS Browser](https://github.com/421581698/LibreTV/actions/runs/46229962057)、[HLS External](https://github.com/421581698/LibreTV/actions/runs/46229962035)、[Collector](https://github.com/421581698/LibreTV/actions/runs/46229962158)、[Redis](https://github.com/421581698/LibreTV/actions/runs/46229962059)、[Preview readiness](https://github.com/421581698/LibreTV/actions/runs/46229962175)。
- 9e034259 的 14 个 commit check runs：**11 success / 1 neutral / 2 failure**。此前“2 长流程仍运行”已过时。
- Workers Builds 独立 check 为 failure；此前台账已根据 Cloudflare 构建分钟配额核查归类为外部阻断，尚不计代码缺陷。以 Cloudflare 最新记录为最终依据。

## 2. 统一缺陷数据库增量

| ID | 等级 | 位置 / 复现 | 证据 | 根因判定 | 修复提交 | 闭环状态 |
| --- | --- | --- | --- | --- | --- | --- |
| PR99-CI-001 | P1（封版门禁） | 9e034259 Preview workflow → phone Chromium audit：354px light/dark PASS，随后 375px light 点击菜单后 `.ipad-nav__sidebar.is-open` 等待超过 10s | job 141243334963，`scripts/ipad-phone-viewport-preview-smoke.mjs:40` | 未定；交互实际故障与 hydration/布局竞争均待区分，不得推定纯测试误报 | f45c1b9d | **待新 SHA CI 复验**；本次添加 handler/布局就绪门禁、失败截图、运行态诊断，不自动重试或掩盖失败 |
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
