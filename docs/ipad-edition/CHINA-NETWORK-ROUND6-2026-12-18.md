# LibreTV PR #99 · 第六轮：TMDB 桥接根因修复、去 Netlify 候选节点与自愈守护

日期：2026-12-18（UTC+8） 分支：`feature/libretv-ipad-edition-product`（PR #99 Draft，未合并、未改 main）
基线：`a943c494`（第五轮报告） 执行主机：Windows Server 2022（`bto6zlssgz562pt`），Node v26.14.0，候选根 `C:\ProgramData\LibreTV-Network-Candidate\`

> 结论先行：**仍为 NO-GO**。本轮修复了第五轮 standalone 上 TMDB 桥接 502/503 的两个真实根因，`configuration / trending / search / discover / details` 全部 200；把 2017 年停更的 OpenResty 1.9.15.1 替换为官方受支持的 nginx 1.28.3；落地并实测了守护任务 P07（杀掉后端进程 2 轮探测内自动拉起并恢复 200）。**未完成**：P08（Workbox/IndexedDB 三级缓存）、P09（首页轻量化/增量分页/预加载/请求合并）、Cloudflare 具名 Tunnel 与 Pages 入口切换（本机仍无 Cloudflare API Token）；三网探针、真机 Safari、Lighthouse、72h 观察仍为外部阻塞。

---

## 一、02 TMDB 根因与修复（本轮核心）

### 根因（两处叠加，均在本机实测复现）

| # | 位置 | 实测现象 | 结论 |
|---|---|---|---|
| 1 | `src/lib/node-guarded-fetch.ts`：把仓库内置 `undici@6.29.1` 的 `Agent` 作为 `dispatcher` 传给 Node 26 的**全局 fetch** | 复现脚本 `fetch(page,{dispatcher: agent})` 17ms 内抛 `TypeError: fetch failed`，cause `invalid onError method` | 运行时内置 undici 与包版本 handler 接口不一致，所有受保护出网请求（含 TMDB 桥接）立即失败 → 桥接返回 null → trending 502 / configuration 503 |
| 2 | `src/lib/ssrf.ts`：`isBlockedByDNS` 用 c-ares 的 `resolve4/resolve6` | 本机（系统 DNS 被代理/TUN 接管）`resolve4('libretv-ipad-preview-proxy.pages.dev')` **6143 ms**，`dns.lookup` **7 ms**；`api.themoviedb.org` resolve4 949 ms vs lookup 0 ms | 4 s DNS 预检超时后 fail-closed 误杀合法公网域名 |

curl 与 Node fetch 的差异（分段实测）：curl 走系统解析器（7 ms 级）且不经过 undici Agent，因此同一主机 curl 直连 pages.dev 200；应用内 fetch 走上述两条路径因而失败。不是网络不可达。

### 修复（保留 SSRF 全部防护与认证，不改业务与 UI）

1. `node-guarded-fetch.ts`：改用**同一份 undici 包**的 `undiciFetch + guardedAgent`，版本始终匹配；`guardedSocketLookup` 的连接期地址校验逻辑不变（仍拒绝私网/混合 DNS/重绑定/空答案）。
2. `ssrf.ts`：新增 `resolveViaSystemLookup()`，优先使用系统解析器 `dns.lookup(hostname,{all:true,verbatim:true})`（与真实 socket 同一套解析）；返回 null（如 Workers 不实现 `dns.lookup`）时回退到 `resolve4/resolve6` + 4 s 超时；ENOTFOUND/ENODATA 直接 fail-closed；任一地址私网即拒绝。
3. 单测：`ssrf-dns.test.ts` 新增 4 条系统解析器用例；`node-guarded-fetch.test.ts` 补齐 mock。`vitest` 3 个文件 **71/71 通过**，`tsc --noEmit` exit=0。

### 修复后真实响应（重建 standalone 后实测，2026-12-18）

| 入口 | 路由 | HTTP | 字节 | TTFB |
|---|---|---|---|---|
| standalone 直连 18110 | `/api/tmdb/configuration` | 200 | 181 | 2.38 s（首次回源） |
| standalone 直连 18110 | `/api/ipad-edition/trending` | 200 | 15278 | 0.32 s |
| 网关 18111 | `/api/tmdb/configuration` | 200 | 181 | 2.42 s |
| 网关 18111 | `/api/ipad-edition/trending` | 200 | 15278 | 0.014 s（进程内缓存命中） |
| 网关 18111 | `/api/tmdb/search?query=流浪地球&region=CN&page=1` | 200 | 203 | 1.91 s |
| 网关 18111 | `/api/tmdb/discover?type=movie&region=CN&page=1` | 200 | 5595 | 1.21 s（第四轮 25 s 超时路由） |
| 网关 18111 | `/api/tmdb/details?type=movie&id=550` | 200 | 158799 | 0.81 s |
| Quick Tunnel | `/api/ipad-edition/trending` | 200 | 15278 | 1.55 s |
| Quick Tunnel | `/api/tmdb/configuration` | 200 | 181 | 1.59 s |

- 桥接方向：standalone → `https://libretv-ipad-preview-proxy.pages.dev`（Pages Function → 预览 Worker → TMDB），**不经过 Netlify**，Pages 入口不会回源到 standalone，无循环。
- 构建产物 `.next` 中 `netlify.app` 引用为 0。
- 未放宽任何缓存策略：`/ipad-edition` 仍为 `s-maxage=900`。

---

## 二、05 网络性能与网关

- 出口：`185.213.240.81`（代理出口，非国内直出，与第五轮一致）；隧道经 Cloudflare 法兰克福边缘（`CF-Ray …-FRA`）。
- 分段（隧道 `/api/ipad-edition/trending`）：DNS 0.249 s → TCP 0.250 s → TLS 0.950 s → TTFB 1.546 s → 总 1.616 s；本地网关同路由：连接 0.009 s，TTFB 0.014 s。
- **OpenResty 1.9.15.1 核查**：openresty.org 官方 Windows 二进制只发布到 `1.9.15.1-win32`（2017 年，内含 nginx 1.9.15），已无维护与安全更新，**不满足受支持版本要求**。
- **替换**：在独立候选中下载官方 `nginx-1.28.3.zip`（2,743,427 B，HTTP 200，nginx.org），解压至 `nginx\nginx-1.28.3`，新建 `config\nginx-1.28.3.conf`（剔除未使用的 Lua，保留 gzip、`/_next/static/` 代理缓存、40r/s 限流、`/healthz`、上游故障 JSON 降级、`server_tokens off`）。`nginx -t` 通过，停用旧 OpenResty（保留原目录与配置用于回滚），nginx 监听 127.0.0.1:18111：
  - `/healthz` 200 9 ms；`/ipad-edition` 200 57743 B 13 ms；`/api/ipad-edition/trending` 200 15278 B 13 ms；CSS 200 96831 B 18 ms。
- 未更换 DNS/未改现有 Pages 入口；公网 TTFB 仍 1.5 s 级，**不满足 P12 的 HTML TTFB ≤500 ms**（瓶颈在本机代理出口与 Quick Tunnel 边缘，非网关）。

---

## 三、03 Cloudflare 接入现状

- 本机仍无 `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`、无 wrangler 登录、账户 zones=0，**无法创建具名 Tunnel、无法把现有 Pages 项目改指新后端**。
- 仓库已有可用写入通道：`.github/workflows/pages-proxy-deploy.yml` 使用仓库 secrets `CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID` 部署 `pages-preview/_worker.js`；但那是「Pages Function → 预览 Worker」，不是指向本候选节点的独立 Preview，本轮未改动该文件、未触发部署。
- Quick Tunnel 仅用于诊断（URL 随进程变化、无 SLA）。

---

## 四、04 P07 / P08 / P09

| 项 | 判定 | 证据 / 说明 |
|---|---|---|
| P07 服务守护与异常恢复 | **PARTIAL（Windows 侧已实测）** | `scripts\watchdog.ps1`：每 20 s 检查 standalone `/api/status`、nginx `/healthz`、cloudflared 进程；连续 2 次失败即重启并写 `logs\watchdog.log`。已注册计划任务 `LibreTV-Candidate-Watchdog`（`/sc onstart /ru SYSTEM /rl HIGHEST`）并启动。**真实验证**：14:34:50 强杀 standalone pid 19136 → 14:34:56 失败(1/2) → 14:35:18 失败(2/2) → 14:35:19 拉起 pid 3392 → `/api/status` 200 14 ms、网关 `/ipad-edition` 200 57743 B。cloudflared 重连分支已写入脚本，未做破坏性实测（重启会更换临时 URL）。无备用节点，不宣称容灾。 |
| P08 Workbox + IndexedDB + 内存/会话缓存 | **NOT DONE** | 本轮未修改任何前端代码；未引入 Service Worker/IndexedDB。需在冻结 UI/UX 前提下独立评审与浏览器真机验证，当前预算内未落地。 |
| P09 首页轻量化、增量分页、预加载、请求合并 | **NOT DONE（仅复用既有能力）** | 现状已有：`tmdb-bridge.ts` 的 `inFlight` 同 URL 请求合并、`fetch-utils.ts` 的进程内 TTL `getCache/setCache`、`/api/ipad-edition/trending` 进程缓存（0.014 s）。未新增首页轻量化/增量分页/预加载改动。 |

---

## 五、最终判定

**NO-GO**（不变）。本轮已闭合：TMDB 桥接 502/503（根因修复 + 多路由 200 实测）、网关受支持版本替换（nginx 1.28.3）、Windows 侧进程级自愈（P07 部分）。

仍未闭合：
1. **P08 / P09 未实现**。
2. **Cloudflare 具名 Tunnel / Pages 入口切换**：需提供 `CLOUDFLARE_API_TOKEN`（Pages/Workers 编辑权限）或授权通过 Actions 修改 Pages 项目源站。
3. **P12 性能与环境**：出口为代理 IP + Quick Tunnel，TTFB 1.5 s 级不达 500 ms；大陆三网探针、实体 iPhone/iPad Safari、Lighthouse ≥90、72 h 稳定观察均无真实环境（BLOCKED）。

## 六、本轮改动文件

- `src/lib/node-guarded-fetch.ts`（改用同一份 undici 的 fetch + Agent）
- `src/lib/ssrf.ts`（系统解析器优先，保留 c-ares 回退与 fail-closed）
- `src/lib/ssrf-dns.test.ts`、`src/lib/node-guarded-fetch.test.ts`（单测）
- `docs/ipad-edition/CHINA-NETWORK-ROUND6-2026-12-18.md`（本报告）

未改动：任何 UI/UX 组件、播放器、业务路由逻辑、缓存策略（`s-maxage=900` 等）、`main`、`netlify.toml`、既有 Pages 入口与工作流。
