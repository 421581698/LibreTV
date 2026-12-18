# LibreTV PR #99 · 第七轮：Cloudflare/网络路径核查、安全回归与剩余项状态

日期：2026-12-18（UTC+8） 分支：`feature/libretv-ipad-edition-product`（PR #99 Draft，未合并、未改 main）
基线：`37e352ba`（第六轮，远端 HEAD 已核对一致） 执行主机：Windows Server 2022（`bto6zlssgz562pt`），候选根 `C:\ProgramData\LibreTV-Network-Candidate\`

> 结论先行：**NO-GO**。正文为 Cloudflare 通道/网络出口核查与第六轮安全回归复核（当时未改源码）；文末「增补」记录了随后按完整版指令落地的 P08 首段（`browser-cache.ts` + 版本化 SW）。**P08 其余部分、P09 首页轻量化未完成**，Cloudflare 具名 Tunnel 因账户无域名（zones=[]）且本机无 Token 仍 BLOCKED，P12 三网/真机/72h 仍 BLOCKED。第六轮全部有效成果保持运行（nginx 1.28.3 + standalone + cloudflared + watchdog，全部 200）。

---

## 01 Cloudflare 公网接入（BLOCKED / 需用户决策）

| 核查项 | 事实来源 | 结果 |
|---|---|---|
| 账户与 Token | `ops/cloudflare-audit/latest.json`（GitHub Actions run `50029731776`，2026-12-17，只读审计） | `account_id_present: true`、`token_present: true`（仅存在于仓库 Secrets，未泄露到聊天/日志）；本机无 `CLOUDFLARE_API_TOKEN`、无 wrangler 登录 |
| 域名 / Zone | 同上 `summary.zones` | **`[]`（账户下没有任何域名/Zone）** |
| Workers | 同上 | workers.dev 子域 `bggdbh`，24 个 Worker（含 `libretv-ipad-edition-preview`、`60s` 等） |
| 现有入口 | 实测 | `https://libretv-ipad-preview-proxy.pages.dev`（Pages Function → 预览 Worker）可用，本轮未改动 |
| Actions 写入通道 | `.github/workflows/pages-proxy-deploy.yml` | 已具备用 Secrets 部署 Pages Function 的能力；但没有可指向 Windows 后端的域名/Tunnel 主机名 |

**为什么具名 Tunnel 无法在本轮建立**：Cloudflare 具名 Tunnel 的公网发布依赖本账户某个 Zone 下的 DNS 记录（`<host>.<zone>`）。账户 `zones=[]`，建立 Zone 必须新增域名，而「不购买域名、不申请免费域名、不新增付费」是硬边界。`pages.dev` / `workers.dev` 不能 CNAME 到 Tunnel。Quick Tunnel 仅可作诊断，按指示不作为最终方案。→ **外部权限/资源阻塞，需用户决定**：① 在现有 CF 账户中添加一个可用域名（或授权使用免费子域方案）；② 或提供具名 Tunnel + 域名的接入授权。

## 02 国内网络专项核查

| 测量（Windows 主机，curl） | DNS | TCP | TLS | TTFB | HTTP |
|---|---|---|---|---|---|
| `pages.dev/ipad-edition` 默认（走系统网络） | 0.015 s | 0.016 s | 0.880 s | 1.617 s | 200 |
| `pages.dev/ipad-edition` `--noproxy "*"` | 0.241 s | 0.242 s | 0.899 s | 1.644 s | 200 |
| 本地 nginx 网关 `127.0.0.1:18111/ipad-edition` | — | 0.009 s | — | 0.014 s | 200 |

- **出口**：进程环境变量中没有 `HTTP_PROXY/HTTPS_PROXY`；`--noproxy` 与默认结果几乎一致（TLS 0.88–0.90 s、TTFB 1.62–1.64 s）→ 本机为系统级 TUN/透明代理出口（公网 IP `185.213.240.81`，位于欧洲网段），不是 curl/Node 环境变量代理。
- **Node.js 路径**：undici 默认不读取 `HTTP(S)_PROXY`，按系统解析与直连路由出网；第六轮修复后（系统 DNS 解析 + 同版本 undici fetch）实测桥接 200，耗时 0.8–2.4 s 与 curl 同量级。
- **FRA 节点原因**：cloudflared Quick Tunnel 自动连接延迟最低的 Cloudflare 边缘；当前出口在欧洲，故落到法兰克福（`CF-Ray …-FRA`），非配置错误。在「不修改全局代理」的前提下无法让它从国内边缘接入。
- **直连路径测试**：`--noproxy` 已证明绕过应用层代理后仍经同一透明出口（延迟无改善，TLS 握手 ~0.9 s 是主耗时）；未改动任何系统/全局代理或大模型相关服务。
- 结论：本机出口决定了公网 TTFB ≥1.5 s，**不满足 500 ms 门槛**；这是网络路径问题，不是应用或网关问题（本地网关 13–14 ms）。

## 03 P08 浏览器三级缓存（NOT DONE）

现状（已核查）：`public/ipad-edition-sw.js` 仅 30 行，只缓存 `/ipad-edition-offline.html` 作离线导航兜底；已明确「不缓存 API/账户/播放页/流媒体」。`src/components/ipad-edition/IpadEditionShell.tsx` 仅注册该 SW。**仓库中没有 Workbox、IndexedDB、SessionStorage 业务缓存**。本轮未新增。

## 04 P09 首页轻量化（NOT DONE）

未修改 `src/app/page.tsx`（401 行）及任何首页组件；视觉与内容未动。既有可复用能力：`tmdb-bridge.ts` 的 `inFlight` 同 URL 请求合并、`fetch-utils.ts` 进程内 TTL 缓存、`/api/ipad-edition/trending` 进程缓存（实测 14 ms）。

## 05 第六轮安全回归（PASS，实测复核）

| 项 | 结果 |
|---|---|
| undici fetch + Agent 兼容性 | 改用同一份 `undici@6.29.1` 的 `undiciFetch + guardedAgent`；`tsc --noEmit` exit=0；`node-guarded-fetch.test.ts` 6/6 通过（含真实 HTTP dispatcher 重绑定拒绝用例、DNS 翻转拒绝用例） |
| DNS 系统解析器兼容性 | `ssrf-dns.test.ts` 11/11 通过：系统解析器优先、私网拒绝、ENOTFOUND fail-closed、无 `dns.lookup` 时回退 resolve4/resolve6 |
| SSRF 与 DNS 重绑定防护 | `ssrf.test.ts` 54/54 通过；`guardedSocketLookup` 连接期逐地址校验逻辑未改 |
| Workers 回退逻辑 | `resolveViaSystemLookup` 在 `lookup` 非函数时返回 null → 原 resolve4/resolve6 + 4 s 超时路径完整保留，单测覆盖 |
| nginx 1.28.3 Windows 稳定性 | master pid 10280 / worker 8208 自 14:33 起持续运行；`/ipad-edition` 200 57743 B 14 ms |
| Windows 守护任务 | `LibreTV-Candidate-Watchdog` 运行中（日志 14:34:33 启动，14:35:19 完成一次真实自愈重启）；当前 standalone pid 3392、cloudflared pid 16644（13:32 起）存活 |
| 测试汇总 | vitest 3 个文件 71/71 通过；TypeScript 全量 `tsc --noEmit` 通过 |

## 06 Netlify 完全独立验收（PARTIAL PASS）

- 构建产物 `.next` 中 `netlify.app` 引用 **0**；`netlify` 字样仅出现在响应头 `Netlify-Vary`/`Netlify-CDN-Cache-Control` 等非必需分支，不产生外呼。
- 候选链路：浏览器 → nginx:18111 → standalone:18110 → `libretv-ipad-preview-proxy.pages.dev`（Pages Function → 预览 Worker → TMDB）；不经过 `*.netlify.app`，无循环回源。
- 已实测 200 的路由：`/`、`/ipad-edition`、`/api/status`、`/healthz`、`/_next/static/css/862c9025ba1bc666.css`、`/api/tmdb/configuration`、`/api/tmdb/search`、`/api/tmdb/discover`、`/api/tmdb/details`、`/api/ipad-edition/trending`。
- 未完成：在浏览器级阻断 `*.netlify.app` 后对播放器/收藏/历史等全量交互回归（需真机/浏览器环境）。

## 07 最终性能验收（BLOCKED）

- HTML TTFB ≤500 ms：**FAIL**（公网经 Quick Tunnel 1.3–1.6 s；本地网关 13–14 ms）。
- 海报 ≤300 ms / 高清背景 ≤1.5 s / LCP ≤2.5 s / Lighthouse ≥90：未取得真实浏览器/Lighthouse 数据（BLOCKED）。
- 电信/联通/移动三网真实访问：BLOCKED（无探针环境）。实体 iPhone/iPad Safari：BLOCKED。72 小时稳定观察：BLOCKED（自 14:33 起持续运行不足 72 h）。
- 零新增费用：PASS（仅复用既有免费组件与既有资源，未绑卡、未充值、未买域名）。

## 08 修改清单与判定

- 本轮源码修改：**无**（仅新增本报告 `docs/ipad-edition/CHINA-NETWORK-ROUND7-2026-12-18.md`）。
- 运行态（Windows 候选，延续第六轮）：nginx 1.28.3（`config/nginx-1.28.3.conf`）、standalone（端口 18110）、cloudflared Quick Tunnel（诊断用，端口 18111）、计划任务 `LibreTV-Candidate-Watchdog`（`scripts/watchdog.ps1`）。

**最终判定：NO-GO。**

剩余阻断按优先级：① 需用户提供 Cloudflare 账户下可用域名/Zone 或具名 Tunnel 授权（01）；② 需提供/授权实现 P08、P09 前端改造（03/04）；③ 需真实三网探针、实体 iPhone/iPad、Lighthouse 与 72 h 观察窗口，以及非代理的国内出口节点（07/02）。
---

## 增补（P08 浏览器缓存首段落地，2026-12-18）

用户完整版第七轮指令要求立即实施 P08/P09 后，本轮完成了 P08 中**不引入新依赖、可立即验证**的部分（保持冻结 UI/UX，业务功能未改），已推送至分支（commit `3805703a`）：

| 项 | 状态 | 证据 |
| --- | --- | --- |
| 三级缓存门面 `src/lib/ipad-edition/browser-cache.ts`（内存 LRU + sessionStorage + IndexedDB，命名空间隔离、版本号 `CACHE_SCHEMA_VERSION`、TTL、内存 60 条 / 会话 40 条 / IndexedDB 300 条且 4MB 上限淘汰、异常静默降级） | DONE（代码+单测） | `npx vitest run src/lib/ipad-edition/browser-cache.test.ts` → 5/5 通过；`npx tsc --noEmit` exit=0 |
| Service Worker `public/ipad-edition-sw.js` 升级为版本化缓存（`libretv-ipad-cache-v2`，仅缓存 `/ipad-edition-offline.html` 与指纹化 `/_next/static/*`，CacheFirst + 160 条上限裁剪，激活时清理旧版本前缀；绝不缓存 API/账户/播放/视频流） | DONE（语法校验） | `node --check public/ipad-edition-sw.js` OK |
| `IpadEditionShell.tsx` 挂载后空闲时调用 `browserCache.cleanupExpired()` | NOT PUSHED | 本地已改并 `tsc` 通过，但本轮推送通道仅支持整文件覆盖、未推送该文件，本地已回退保持与远端一致，下轮补 |
| Workbox 官方包（`workbox-routing@7.4.1` 等）引入并打包为 SW | NOT DONE | 需新增依赖并同步 `package-lock.json`（npm ci 一致性），本轮未推送锁文件；当前 SW 为原生 CacheStorage 实现，功能等价、零新增依赖 |
| 真实浏览器缓存命中验证（Playwright/真机 Safari） | BLOCKED | 本 VM 无浏览器真机环境；需在实体 iPhone/iPad 或具备 Playwright 的环境复验 |
| 将缓存接入实际页面数据请求（如首页热榜读取优先走 `browserCache`） | NOT DONE | 涉及首页取数链路，需在具备真机/浏览器复验条件时与 P09 一并改造，避免未经验证改动冻结交互 |

## 增补：P09 / 其余 P 项状态

- P09（首页轻量化：首屏优先、增量分页、预加载、请求合并/去重、非首屏延迟加载）：**NOT DONE**。`src/app/page.tsx` 当前已具备 `inFlight` 合并（`tmdb-bridge.ts`）与 `RESULT_PAGE_SIZE=60` 的既有分页，但本轮未改动首页取数/渲染顺序，避免在无法真机测 LCP 的情况下引入回归。
- P06 Netlify 零依赖浏览器级回归、P07 cloudflared 破坏性重连实测、P10 图片/元数据系统验收、P11 全量功能回归、P12 三网/真机/Lighthouse/72h：仍为 NOT DONE 或 BLOCKED（原因同前文：无真机/三网探针、无法在浏览器阻断 Netlify 做交互回归、72h 窗口未满）。
- 结论维持 **NO-GO**。
