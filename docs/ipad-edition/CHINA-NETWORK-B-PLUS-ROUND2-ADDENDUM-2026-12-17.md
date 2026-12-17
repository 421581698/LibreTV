# 第二轮附件：零成本入口突破 + 七条路线实测台账（2026-12-17）

> 本文件是 `CHINA-NETWORK-B-PLUS-ROUND2-2026-12-17.md` 的增量附件。主报告“账户无域名即无入口”的结论已被本轮实测推翻——**不需要买域名**。

## 一、决定性发现：pages.dev 可直连，workers.dev 不可

同一大陆侧出口、同一时段、同一 curl 参数实测：

| 目标 | HTTP | DNS | TLS | TTFB | 大小 |
|---|---|---|---|---|---|
| `libretv-ipad-edition-preview.bggdbh.workers.dev/` | **超时 12s / 0 字节** | 0.005s | 未建立 | — | 0 |
| `demo.pages.dev/` | **200** | 0.004s | 2.145s | 3.113s | 6 687 |
| `pages.dev/`（根） | 301 | 0.007s | 1.359s | 1.801s | 167 |
| `libretv-ujes.netlify.app/` | **503** | 0.005s | 0.329s | 0.597s | 95 |
| `www.cloudflare.com/cdn-cgi/trace` | 200 | 0.007s | 1.475s | 2.590s | 222 |

结论：阻断是**针对 `workers.dev` 这个域名族**的，不是 Cloudflare 边缘或 TLS 的问题。`pages.dev` 同属 Cloudflare 边缘，大陆可正常完成 DNS→TCP→TLS→HTTP。

## 二、已落地的零成本入口（真实可访问，未花一分钱）

新增 `pages-preview/_worker.js`（Cloudflare Pages Function，纯反向代理，无缓存、无改写、不绕鉴权）+ `.github/workflows/pages-proxy-deploy.yml`（自动建项目并部署，API 答复与部署日志落盘）。

- Pages 项目：`libretv-ipad-preview-proxy`，id `11b5fc0b-357b-45e1-aa4d-2ffeb96b01f5`，域名 `libretv-ipad-preview-proxy.pages.dev`（`ops/pages-proxy/create.json`、`get.json`）
- 大陆侧实测（同一出口）：
  - `/` → **200 / 15 577 B**（与 Worker 直出字节数一致）
  - `/ipad-edition` → **200 / 25 024 B**，返回真实 Next SSR HTML（`<html lang="zh-CN">`、真实 `_next/static` 链接）
  - `/api/ipad-edition/trending` → **200 / 14 935 B**，真实 TMDB 数据（`{"movies":[{"provider":"tmdb","title":"火遮眼"...`）
  - `/_next/static/css/862c9025ba1bc666.css` → **200 / 96 831 B**
  - `/api/tmdb/discover?type=movie&page=1` → 25s 超时（该端点上游慢/被限，**未通过**，需单独查明）

这一步满足“页面 + API + 静态资源真实响应且大陆可达”，但**尚不满足**三网分别验证与真机验证（需真实运营商线路与设备）。

## 三、P0-03 页面级 ISR：根因找到并已修，验证进行中

根因不是“KV 没绑定”，而是两条：

1. `wrangler.ipad-edition-preview.toml` 里 `assets` 没有 `run_worker_first` → Workers 静态资源**直接**应答 `/ipad-edition`，请求根本不进 Worker（`x-nextjs-prerender: 1` 来自构建产物 `_headers`）。
2. `defineCloudflareConfig` 的 `enableCacheInterception` 默认 `false` → 即便请求进了 Worker，也不会用增量缓存作答。

已改：`run_worker_first = ["/ipad-edition"]` + `enableCacheInterception: true`（保留 `kvIncrementalCache` 与 `queue: "direct"`）。

已取证的中间结果（`ops/isr-cache/regeneration.json`，海外 runner）：KV 命名空间真实持有 45 条运行时条目、抽样 12 条均有 `lastModified`；跳部署出现新 buildId 分区（`_QBGtZYWCPrU-XCVHy2v2`）并写入 12 条新 `.cache` 条目。**这证明持久化与写入真实发生，但不等于“同一页面条目过期后重生成”**——该结论要等 run=5（含 `run_worker_first` 的构建）跑完，结果自动提交为同名文件的新版本。

## 四、七条路线台账

| # | 路线 | 状态 | 实测依据 / 阻塞点 |
|---|---|---|---|
| 1 | Netlify 200 Rewrite 反代 Worker | **不可行（本轮）** | 站点与精确部署域均 503 `usage_exceeded`，无法产生新部署；`netlifyStatus.statusState=missing`，连状态上报都没了 |
| 2 | OpenNext 源码级 ISR 深挖 | **已完成并修复** | 定位 `enableCacheInterception` 默认 false、`run_worker_first` 缺失两处根因；`queue:"direct"` 免 DO/Queues；已提交修复 |
| 3 | 花生壳固定公网入口 | **外部阻塞** | 需贝锐账号与客户端隧道凭据，仓库内无凭据；不做猜测性接入 |
| 4 | Netlify 原生 Next Runtime + ISR | **不可行（本轮）** | 与 #1 同一阻塞：无部署额度，任何 Netlify 能力都起不来 |
| 5 | Pages + Functions + 服务绑定 | **已落地并通过基础连通性** | 见第二节；`pages.dev` 大陆 200，页面/API/静态资源均通 |
| 6 | 免费域名（EU.org / US.KG / DuckDNS / FreeDNS / DNSExit） | **不推荐，未采用** | Cloudflare Zone 要求把 NS 委派给它；DuckDNS/FreeDNS/DNSExit 这类仅给 A/CNAME 记录的子域无法满足；EU.org 需人工审批（数天到数周）且已是长期排队；US.KG 政策与稳定性风险高。既然 pages.dev 已通，无需再押注这类域名 |
| 7 | D1 / DO SQLite 替代 KV | **暂不启动** | 前置条件是“KV 通不过页面级一致性验收”，目前该验收尚未跑完；不重复建设 |

## 五、成本核查（全部 0 元）

| 资源 | 用量 | 费用 |
|---|---|---|
| Pages 项目 1 个 + Functions 调用 | 免费额度 500 次构建/月、无限静态请求、Functions 10 万次/日 | 0 |
| Workers 预览 1 个 | 免费 10 万请求/日 | 0 |
| KV `libretv-isr-cache-preview` | 45 条，远低于 1 000 写/日 | 0 |
| 域名 / 银行卡 / R2 / Netlify 充值 / 腾讯系 | 全部未使用 | 0 |

## 六、技术选型建议

1. **入口**：短期用 `libretv-ipad-preview-proxy.pages.dev`（零成本、已通、页面/API/静态资源均验证）。它只是传输层代理，不改变任何产品行为。
2. **ISR**：`KV incrementalCache + run_worker_first + enableCacheInterception + queue:"direct"` 为第一选择；等 run=5 给出“同 key `lastModified` 前进”的证据后再定性。若并发一致性不过，再上 DO Queue（仍是免费额度内）。
3. **不建议**为通过验收去买域名、绑卡或开 R2；也**不建议**把 Netlify 或免费二级域当作主线。

## 七、仍未闭合（需要外部条件）

- 电信/联通/移动分别验证：当前只有单一大陆出口，三网需真实线路或三网探针节点。
- 真机验收与 72h 观察：需真实设备。
- 花生壳路线：需你提供账号或明确放弃。
- `/api/tmdb/discover` 经代理超时：需单独定位（是上游 TMDB 慢，还是该端点在 Worker 侧被限）。

在以上闭合前，整体维持 **NO-GO**；但“无域名即无法恢复入口”这一前提已不成立。
