# LibreTV B+ 国内网络专项 · 第二轮基础设施攻坚 — 正式研发报告

- 报告时间：2026-12-17（UTC+8）
- 分支：`feature/libretv-ipad-edition-product`（PR #99，Draft 保持，未合并、未改 main、未部署生产）
- 本轮最高优先级：恢复国内公网入口 + 解除 Netlify 单点依赖
- 总判定：**NO-GO（入口仍未恢复）**，但基础设施侧取得三项可复现的硬结论

---

## 一、一句话结论

Cloudflare 侧 Worker 本体完全健康（海外 runner 实测 5/5 路由 200、TMDB 数据 200），**唯一阻塞点是 `*.workers.dev` 域名在大陆被网络层阻断，而该 Cloudflare 账户没有任何自有域名（zones=0），因此“自有域名 + 免费自定义域”这条零付费入口路径当前无法执行**。这不是代码问题，是账户资产问题，需要你提供一个已拥有的域名，否则入口无法在本轮恢复。

---

## 二、P0 台账（逐条按“已证明/未证明”列）

| 编号 | 目标 | 状态 | 硬证据 |
|---|---|---|---|
| P0-01 | 恢复国内公网入口 | **BLOCKED（账户无域名）** | `ops/cloudflare-audit/latest.json`：zones=[]、R2 未启用、24 个 Worker；大陆侧 `*.bggdbh.workers.dev` 12s 超时 0 字节；runner 侧同 URL 200/15 577 B/TTFB 447 ms |
| P0-02 | Cloudflare 独立部署可用性 | **已证明** | `Build and deploy isolated iPad Edition Preview` 在 `bd16e3a` / `94f82b0` 均 success；Worker 侧 `/`、`/ipad-edition`、`/settings`、两个 API 全部 200（`ops/isr-cache/verification.json`） |
| P0-03 | 持久化缓存 + ISR 真实再生 | **持久化已证明；页面级 ISR 再生未证明** | 见第三节 |
| P0-04 | 首页真正静态化 | **未开工（有意延后）** | 需要可达入口做视觉回归；本轮入口不可达，动 335 kB 客户端壳会造成“无法验证的冻结 UI 变更”，风险高于收益 |
| P0-05 | TMDB/Bangumi 可用性 | **Worker 侧已证明 TMDB 可用** | `/api/tmdb/discover?type=movie&page=1` 200 / 5 684 B / 110 ms；`/api/ipad-edition/trending` 200 / 14 902 B / 180 ms（均为真实响应体，非 Mock） |
| P0-06 | 工程缺陷与 CI 修复 | **已完成** | TS2344 消除（`tsc --noEmit` 0 错，CI "Verify iPad Edition foundation" 连续 success）；性能链路已能区分“基础设施不可用”与“指标不达标”（见第四节） |
| P0-07 | 双平台容灾 | **BLOCKED** | Netlify 侧 503 `usage_exceeded`，状态上报已消失（`netlifyStatus.statusState=missing`），无第二个可测平台 |
| P0-08 | 国内三网 + 真机 + 72h | **未开始（入口不可达）** | 无入口则无法产生任何真实测量，按指令不得用海外网络冒充 |

---

## 三、P0-03：持久化缓存到底通没通（含一次自我纠错）

**第一次探针的结论是错的，必须说明。** 首轮 `isr-cache-verify.py` 两次输出“0 条缓存条目”，看起来像“绑定没生效”。随后用只读 API 直接查 Worker 部署绑定，得到相反事实：

- 部署实际绑定：`NEXT_INC_CACHE_KV → a1afd00ac7134d8f95918480487448b4`（`ops/cf-bindings/latest.json`，`cache_binding_present_in_deployment: true`，命名空间匹配预览专用空间）
- 该命名空间 **真实存在 45 条运行时写入**，键形如 `ipad-preview-2026-12/<buildId>/<sha256>.cache`，跨多个 buildId 分区
- 因此“0 条”是探针缺陷：那次运行的工作流漏传了 `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` 环境变量，脚本把“凭据缺失导致的空列表”当成了“没有写入”

已修复并重跑：`scripts/isr-cache-regen.py` 把“凭据缺失”和“KV 列表失败”都设为硬失败（exit 2），不再允许空结果冒充证据；同时把“再生”定义为**同一 key 的 `lastModified` 在重验证窗口后前进**。该次运行（run=4）在本报告落稿时仍在 960s 等待窗口内，结果将自动提交为 `ops/isr-cache/regeneration.json`。

**架构层面的真实发现**（比“是否再生”更重要）：`/ipad-edition` 虽然声明了 `dynamic='force-static'` + `revalidate=900`，但落地形式是构建期预渲染产物，由 Workers 静态资源直接提供（响应头 `x-nextjs-prerender: 1`、`x-nextjs-cache: HIT`），请求根本不会进入增量缓存，所以“页面级 ISR 再生”在这条路由上不可能被观测到。KV 里那 45 条全是 `.cache`（数据缓存），不是 `.prerender`。
结论：**增量缓存已接通并被真实使用（数据层），但页面级 ISR 在这个部署形态下是“静态资产 + 永不重验证”**——这正是你禁止的“配置存在但不生效”，它在事实层面成立。

---

## 四、P0-06：性能链路已能区分三类失败

`measure` 长期以来只有“红”一种状态，无法判断是基础设施还是指标。本轮改造后：

1. 新增 `scripts/preview-origin-classify.mjs`，在测量前先判定有没有“可测量的精确 origin”（自行从 commit status 解析 Netlify 精确部署 ID，拒绝可变别名；同时探测 Cloudflare 预览域仅作诊断，**明确标注其不能作为国内验收依据**）。
2. 工作流按分类分流：无可用 origin → 跳过所有测量，输出 `::error title=Blocked by infrastructure::` 并以“基础设施阻塞”失败，**不产生任何性能结论**；有可用 origin → 原封不动跑原有全部阈值（HTML P95 ≤500 ms、LCP P95 ≤2500 ms、海报 P95 ≤300 ms、Lighthouse ≥90 等，一条未放宽）。
3. 分类结果落盘：`ops/china-perf/origin-classification.json`，实测内容为 `status=BLOCKED_INFRASTRUCTURE`，`netlifyStatus.statusState=missing`，Cloudflare 诊断 `SERVING/200/447 ms`。
4. 另留 `vars.CHINA_PERF_ORIGIN` 入口：一旦你把域名接上 Cloudflare，填这个变量即可让门禁直接测国内可达的精确 origin，不用改代码。

---

## 五、零新增付费核查

| 资源 | 用量/状态 | 费用 |
|---|---|---|
| Cloudflare Workers | 免费计划，预览 Worker 1 个 | 0 |
| KV `libretv-isr-cache-preview` | 45 条写入，远低于 1 000 写/日、10 万读/日 | 0 |
| R2 | **未启用**（需 Dashboard 开通，大概率要求绑卡）→ 已按零付费口径改走 KV | 0 |
| Netlify | 不充值、不升级，保持 503 | 0 |
| 域名 | **未购买**（指令禁止） | 0 |
| 腾讯系服务 | **未使用**（EdgeOne 已排除） | 0 |

---

## 六、本轮落地的代码与证据文件

- `open-next.config.ts`：`kvIncrementalCache` + `queue:"direct"`（让重验证在请求内同步发生，可从响应可观测）
- `wrangler.ipad-edition-preview.toml`：`NEXT_INC_CACHE_KV` 绑定 + `NEXT_INC_CACHE_KV_PREFIX`
- `src/lib/search-source-validation.ts`（`validateSources` 迁出）+ `route.ts` / `route.test.ts` 改 import（TS2344 根治）
- `scripts/preview-origin-classify.mjs`、`.github/workflows/china-netlify-preview-performance.yml`（三类失败分流）
- `scripts/cf-bindings-check.py`、`.github/workflows/cf-bindings-check.yml`、`ops/cf-bindings/latest.json`（绑定硬证据）
- `scripts/isr-cache-regen.py`、`.github/workflows/isr-cache-verify.yml`（凭据强制 + 再生判定）
- `ops/cloudflare-audit/latest.json` / `reachability.json`、`ops/isr-cache/namespace.json`、`ops/isr-cache/verification.json`、`ops/china-perf/origin-classification.json`

---

## 七、需要你做的（唯一能解锁入口的动作）

**提供一个你已拥有的域名**（任意注册商），在 Cloudflare 免费计划里 Add site 后把 NS 指过来。拿到之后可以立即：
1. 给预览 Worker 加 `preview.your-domain.com` 自定义域；
2. 用同一个方案验证 DNS/TCP/TLS/HTTP 全链路在大陆的可达性；
3. 把 `vars.CHINA_PERF_ORIGIN` 指到该域名，让性能门禁跑出真实国内数据；
4. 之后再动首页静态化（P0-04），因为那时才有可验证的视觉回归入口。

替代方案（按零付费约束排在后面，需你点头）：允许 R2 在 Dashboard 开通（可能需绑卡）；或允许用 Cloudflare 免费 `pages.dev` 等其他免费子域——但同样面临与 workers.dev 相同的阻断风险，不推荐先试。

---

## 八、明确不做的事（对齐指令）

未新建分支、未拆 PR、未改 main、未合并、未部署生产、未动冻结 UI/UX 与播放器引擎/点播源、未使用腾讯网络服务、未购买域名、未充值、未放宽任何验收阈值、未用 Mock 或海外数据冒充国内验收。
