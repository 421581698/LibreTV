# LibreTV 国内网络极速优化专项 B+ · 研发执行与真实验收记录（2026-12-17）

- 仓库：`421581698/LibreTV`
- PR：#99（Draft，保持 Draft，未合并、未发布生产）
- 分支：`feature/libretv-ipad-edition-product`
- 审计基准 HEAD：`31959cedf75b59f44e628777e3f9e791218b35ee`（2026-12-17T00:31:51Z 更新）
- 执行环境：Linux 云主机（执行机 egress 位于中国大陆侧代理，对 `api.themoviedb.org`、`*.workers.dev` 呈现与中国大陆一致的不可达行为；**不等于**移动/联通/电信三网真机环境）
- 新增费用：0 元（未开通任何新服务、未新增依赖、未改动任何账号配额配置）

> 术语说明：本轮指令中的「B01–B10 研发台账」在仓库内不存在（全仓库检索 `B01`/`B10` 仅命中 `package-lock.json` 与二进制图片）。PR #99 正文中的实际台账体系为 2026-12-12 批次 `T01–T10`，本文件以该 T 体系与 `docs/ipad-edition/` 下历次验收文档作为台账基准，不虚构 B 编号。

## 一、真实链路审计结果（P0）

### 1.1 本机/境外基线连通性（实测，2026-12-17 17:0x CST）

| 目标 | 结果 | 关键数据 |
| --- | --- | --- |
| `api.themoviedb.org/3/configuration` | **不可达** | `curl` exit 56，连接被重置，TLS 未建立（与中国大陆对 TMDB API 的封锁行为一致） |
| `image.tmdb.org` | 可达 | TLS 1.94s，TTFB 2.20s（根路径 404） |
| `libretv-ipad-edition-preview.bggdbh.workers.dev` | **不可达** | HTTP CONNECT 隧道 20s 超时，无任何字节返回 |
| `60s.bggdbh.workers.dev` | **不可达** | 同上 |
| `libretv-ujes.netlify.app`（Deploy Preview 站点） | **服务不可用** | `HTTP/2 503`，body：`{"error":"usage_exceeded","message":"Usage exceeded"}`，`netlify-request-id: 01MA1KAJBSHXM08C4P6BMMBXGZ` |
| `github.com` | 可达（对照） | TTFB 0.27s |

结论：当前该产品的两个对外边缘入口在中国大陆侧**同时失效**——Netlify 站点因免费额度用尽返回 503，Workers 域名被网络层阻断。这不是代码缺陷，但直接决定了下文的验收结论。

### 1.2 首页 ISR 是否真实生效（构建产物为证）

`next build` 路由表（基准 HEAD，实测）：

```
┌ ○ /                                    218 B    335 kB
├ ○ /ipad-edition                      6.82 kB    174 kB    15m    1y
```

- `/` 为 `○ Static`：构建期预渲染，**没有** `revalidate`，HTML 在构建时冻结。它本身是纯客户端壳（335 kB First Load JS），不承担服务端数据渲染，因此「ISR 未生效」在 `/` 上的准确表述是：**没有服务端数据注入，首屏数据全部依赖客户端 JS 执行后发起的跨境 API 请求**。
- `/ipad-edition` 具备完整机制：`force-static` + `revalidate = 900` + `readPublicHomeSeed()` + 首屏海报 preload 脚本，构建表显示 `Revalidate 15m`。
- **Cloudflare 侧 ISR 无法真实再生**：`open-next.config.ts` 仅调用 `defineCloudflareConfig()`，未配置 `incrementalCache`（R2/KV）绑定；`wrangler*.toml` 中也没有任何 KV/R2 绑定。OpenNext 在无增量缓存绑定时不能持久化 revalidate 结果，`15m` 的再生成在 Workers 运行时不会落盘。**这是本轮无法用代码修补的基础设施缺口**（需要 Cloudflare 账号创建免费 R2/KV 命名空间并绑定，超出本次只读部署授权）。

### 1.3 Netlify Preview Performance 失败根因（真实证据）

同 HEAD（`31959ce`）的 13 个 check runs 实测：12 个 `success`、1 个 `skipped`（verify-readiness）、**1 个 `failure`：`measure`（LibreTV China Netlify Preview Performance，run 49941784247）**。

根因不是性能不达标，而是**被测量对象不存在**：

1. 该 HEAD 的 combined commit status 为 `state=pending`、`total_count=0`——没有任何 `netlify/libretv-ujes/deploy-preview` 状态上下文，即**本次 head 并没有产生 Netlify Deploy Preview**。`scripts/china-preview-performance.mjs` 依赖该上下文解析被测 origin，解析不到即失败。
2. 站点本身也已不可服务：`libretv-ujes.netlify.app` 返回 `503 usage_exceeded`。
3. 因此 `measure` 的失败是**配额/部署链断裂**，不是 LCP/TTFB 超标的证明。

### 1.4 三级缓存现状（代码级核查）

| 层级 | 实现位置 | 现状 |
| --- | --- | --- |
| L1 浏览器 | `/api/tmdb/discover`、`/api/tmdb/details`、`publicCatalogCacheControl()`、`image-cache-policy.ts` | **已实现**：目录接口 `public, max-age=900`；海报 `max-age≤3600, no-transform`；React Query `staleTime 60s` |
| L2 CDN 边缘 | `Netlify-CDN-Cache-Control`（durable, s-maxage, stale-while-revalidate）、`Netlify-Vary: query` | **已实现**但当前**无可用边缘**（Netlify 503 / Workers 被阻断） |
| L3 服务端 | `fetch-utils` 进程内 TTL Map、`loadDetail()`（含 stale 保留 24h）、`loadHomeTrendingResponse()` single-flight + stale 回退 | **已实现**（进程内，实例间不共享） |

请求合并、缓存穿透防护（仅成功响应入缓存）、故障降级（stale 回退）均已具备；本轮补齐的是**上游熔断**与**同源请求合并**两处空缺（见第二节）。

### 1.5 其他实测缺陷（存量，非本轮引入）

- `next.config.ts` 中 `eslint.ignoreDuringBuilds: true` 与 `typescript.ignoreBuildErrors: true` 同时开启，构建门禁实质关闭。
- `src/app/api/search/route.ts` 额外导出 `validateSources`，与 Next 生成的路由类型校验冲突：在 `.next/types` 存在时 `tsc --noEmit` 报 `TS2344`。已用「stash 本轮改动」复现，确认**与本轮改动无关**。本轮未修改该文件（避免在无法部署验证的前提下改动核心搜索链路），修复建议见第五节。

## 二、本轮代码变更（5 个文件：3 个源码 + 2 个测试）

提交前本地门禁实测：`tsc --noEmit` 0 错误（干净树）、`vitest run` 268 文件 / 2066 通过 / 1 跳过 / 0 失败、`next build` 成功且路由体积无变化。

推送后已在 `378e181` 上重跑同一门禁：`vitest run` 268 文件 / 2066 通过 / 1 跳过 / 0 失败（`VITEST_EXIT=0`）；`tsc --noEmit` 在 `.next/types` 存在时仍只报 1.5 节所述的存量 `TS2344`（`TSC_EXIT=2`，与本轮改动无关，`next build` 因 `ignoreBuildErrors: true` 不受影响）。

### 2.1 新增 `src/lib/upstream-circuit.ts`：上游熔断（对应任务 08 + 04）

进程内熔断器，语义严格限定：

- 只统计有关**传输层故障**（DNS/TCP/TLS/超时）与 `5xx`；`429` 交给既有 `tmdb-request-gate` 处理；`400/401/404` 与载荷校验失败**永不**触发熔断。
- 连续 3 次故障开启熔断，冷却 30s 起、失败则翻倍、上限 5min。
- 冷却结束进入半开：**同一时刻只放 1 个探测请求**，避免窗口到期瞬间被并发重新打满。
- 熔断期间调用方**立即失败**，交由已有的 stale 快照 / 桥接 / 错误页路径处理，不新增数据源、不伪造数据。

### 2.2 `src/lib/tmdb.ts`：熔断接入 + 同源请求合并（对应任务 04 + 05）

- `fetchTmdb()` 在熔断开启时直接抛 `TMDB_HTTP_503`（带 `Retry-After`），不再让首屏等待 2×8s 的重试预算。实测依据：中国大陆侧 `api.themoviedb.org` 连接被重置，原逻辑每次耗尽重试才降级。
- `fetchTmdbJson()` 对**完全相同的并发请求**只发起一次跨境请求（键为 path + 排序后的参数），每个调用方独立 `JSON.parse` 自己的副本，避免路由之间互相篡改载荷；**不保留已完成的响应**，因此不构成与 Data Cache 重复的第二层缓存。
- 门禁自身的本地拒绝（`X-LibreTV-Metadata-Backpressure`）不计入熔断失败，避免无上游证据就熔断。

### 2.3 `src/lib/tmdb-bridge.ts`：桥接主机熔断（对应任务 08）

桥接主机是 Workers 域名，在中国大陆不可达（1.1 节实测）。原逻辑每次详情请求都要为它付 4s/15s 的传输超时。现在连续 3 次传输故障后直接判定「桥接不可用」并返回 `null`，调用方立刻走原生凭据路径 / stale 快照 / 错误页；冷却后单次探测自动恢复。

### 2.4 测试

- `src/lib/upstream-circuit.test.ts`（6 例）：阈值、冷却、半开单探测、成功复位、退避翻倍、上限封顶。
- `src/lib/tmdb-resilience.test.ts`（7 例）：并发合并只发一次、载荷互不共享、不保留已完成响应、不同查询不合并、传输故障 3 次后快速失败且**不再发起第 4 次外呼**、冷却后半开探测恢复、`404` 不触发熔断。

## 三、真实性能数据（明确标注测量条件）

### 3.1 本机生产构建实测（`next start`，localhost，非中国大陆三网）

| 指标 | 样本 | 结果 |
| --- | --- | --- |
| `/` HTML TTFB | 热态 5 次 | 4.6 / 4.9 / 5.2 / 7.3 / 75.6（冷启动）ms，body 15 712 B |
| `/ipad-edition` HTML TTFB | 热态 3 次 | 6.4 / 7.0 / 48.6（冷启动）ms，body 25 138 B |
| `/api/ipad-edition/trending`（TMDB 与桥接均不可达时） | 6 次 | 34 / 49 / 14 / 7 / 8 / 8 ms，稳定返回 `502 TRENDING_UNAVAILABLE`，**无 4s/16s 堆积** |
| 首屏 JS | 构建产物 | `/` 335 kB，`/ipad-edition` 174 kB（与改动前完全一致，无回归） |

**这些数字不能作为国内验收数据**：它们是同机 localhost 的渲染耗时，不含任何跨境 RTT、运营商链路、TLS 建连与 CDN 命中。

### 3.2 无法完成的验收项（如实标注，不替代、不推算）

| 验收项 | 目标 | 状态 | 原因 |
| --- | --- | --- | --- |
| 首页 TTFB 中位数 | ≤500ms | **BLOCKED** | 无可达的国内边缘（Netlify 503 / Workers 被阻断），无三网真机 |
| 首页 TTFB P95 | ≤1000ms | **BLOCKED** | 同上 |
| 首页 LCP | ≤1.5s | **BLOCKED** | 同上；另 `/` 首屏 335 kB JS 在弱网下本身即为结构性风险 |
| 热门海报缓存 P95 | ≤300ms | **BLOCKED** | 无可用 CDN 边缘实测 |
| 搜索接口 P95 | ≤800ms | **BLOCKED** | 依赖真实点播源与国内出口 |
| 详情缓存 P95 | ≤500ms | **BLOCKED** | 依赖可达的 TMDB 通道或桥接 |
| 请求成功率 ≥99.9% | — | **BLOCKED** | 无连续可用窗口 |
| 移动/联通/电信 | PASS×3 | **BLOCKED** | 本环境为中国大陆侧单一 egress，非运营商真机；按指令不得冒充 |
| iPhone/iPad Safari 真机 | PASS | **BLOCKED** | 无真机接入 |
| 冷/热缓存对照、72h 稳定性 | PASS | **BLOCKED** | 站点当前不可服务（503/阻断），无法持续采样 |
| 新增费用 | 0 元 | **PASS** | 未开通任何服务、未新增依赖 |

## 四、B01–B10（对应 T01–T10）任务台账 · 最新真实状态

| 任务 | 内容 | 状态 | 证据 |
| --- | --- | --- | --- |
| T-01 | 首页极速化 | **部分完成 / 边缘侧阻塞** | `/ipad-edition` 已有 ISR+种子+preload；`/` 为 335 kB 客户端壳，无服务端种子；Workers 无增量缓存绑定 |
| T-02 | 三级智能缓存 | **已完成（代码级）** | L1/L2/L3 三层均存在（1.4 节）；本轮补熔断与合并；L2 无可用边缘 |
| T-03 | 海报极速引擎 | **已完成（代码级，未实测）** | `image-cache-policy` 公开缓存 + `SmartImage` 候选链/HDR 回退/失败兜底；当前无边缘可测 |
| T-04 | 跨境请求优化 | **本轮改进** | 共享 Undici Agent（connections 4, keep-alive）+ 熔断 + 同源合并；`api.themoviedb.org` 重置已实测 |
| T-05 | 影视资料加速 / 429 | **已完成（代码级）** | `tmdb-request-gate`（429 冷却、并发上限、Retry-After）+ 本轮熔断；429 真实复现需可达 TMDB 凭据 |
| T-06 | 搜索极速化 | **已完成（代码级，内部缓存）** | `/api/search` 30s 进程内缓存 + single-flight + 流式分源；跨实例共享需 Redis（未新增） |
| T-07 | 国内线路优化 | **BLOCKED** | 三网真机不可得；EdgeOne 属腾讯服务，按约束排除；不得把 Cloudflare 免费全球网等同于中国大陆 CDN |
| T-08 | 网络自动恢复 | **本轮改进** | 熔断 + 半开探测 + stale 回退 + `loadDetail` 24h 保留 + 桥接快速降级 |
| T-09 | 全量 CI | **部分** | 基准 HEAD `31959ce`：13 个 check，12 success / 1 skipped / 1 failure（`measure`，见 1.3）。本轮提交头 `378e181` 的 13 个 check（2026-12-17T09:24Z 查询）：10 success / 1 skipped（verify-readiness）/ 2 仍 in_progress（`measure`、`Build and deploy isolated iPad Edition Preview`）→ 后两者依赖 Netlify 额度，预期继续阻塞 |
| T-10 | 交付与封版 | **NOT SEALED** | 本文件 |

## 五、剩余风险与阻塞清单

1. **【致命】Netlify 免费额度耗尽**：站点返回 `503 usage_exceeded`，且当前 HEAD 无 Deploy Preview 状态 → 所有「边缘缓存 / Preview 性能」验收与 CI 性能门禁全部失效。处置：等待配额重置或另行授权额度，**不得以调整验收阈值绕过**。
2. **【致命】`*.workers.dev` 在中国大陆不可达**：TMDB 桥接与 60s 上游均依赖该域名。处置方向：把桥接迁到已有自有域名（Cloudflare 免费自定义域 + 现有 Worker），或改用 Netlify 侧原生 TMDB 凭据；两者都需账号侧操作授权。
3. **【高】Cloudflare 侧无 ISR 增量缓存绑定**：`15m` revalidate 在 Workers 上不会真正再生。处置：创建免费 R2/KV 命名空间 → `open-next.config.ts` 启用 `incrementalCache`。
4. **【高】`/` 首屏 335 kB JS**：弱网 LCP 结构性风险。处置：将首页非首屏区块 `next/dynamic` 化（需真机与视觉回归验证后再动）。
5. **【中】构建门禁被关闭**：`ignoreBuildErrors` / `ignoreDuringBuilds` 均为 `true`。
6. **【中】存量类型缺陷**：`src/app/api/search/route.ts` 导出 `validateSources` 导致 `.next/types` 校验失败（已复现为存量）。建议抽到 `src/lib/source-validation.ts` 并同步测试引用——本轮**未**修改核心搜索路由，避免不可验证改动。
7. **【中】真机与三网证据缺失**：Safari 真机、三网、72h 稳定性全部无证据。

## 六、最终结论

**NO-GO（不具备封版条件）**。

本轮完成了可验证范围内的真实工程改进（熔断、请求合并、桥接降级）与全量回归（2066 项测试通过、构建通过、体积无回归），但指令第 5 节的性能验收目标在当前基础设施条件下**无法通过真实数据达成或证明**：

- 对外边缘当前不可服务（Netlify 503）或被网络阻断（workers.dev），
- 无中国大陆三网真机、无 Safari 真机、无 72 小时稳定窗口，
- Cloudflare 侧 ISR 缺少增量缓存绑定。

按指令要求：不以理论推算、模拟数据或历史 CI 冒充验收结果；不擅自降低验收标准；PR #99 保持 Draft，不合并、不发布生产。

解除阻塞所需（按优先级）：Netlify 额度恢复或迁移边缘 → 桥接改用自有域名或原生凭据 → Cloudflare 免费 R2/KV 绑定 → 三网与真机验收窗口。
