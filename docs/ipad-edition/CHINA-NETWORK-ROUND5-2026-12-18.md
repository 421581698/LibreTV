# LibreTV PR #99 · 第五轮：成熟技术整体复用（去 Netlify 依赖）候选架构实测报告

日期：2026-12-18（UTC+8） 分支：`feature/libretv-ipad-edition-product`（PR #99 Draft，未合并、未改 main）
执行主机：Windows Server 2022 Datacenter（`bto6zlssgz562pt`，16 逻辑核 / 31 GiB，C: 55.8 GB 空闲），Node v26.14.0，工作根 `C:\ProgramData\LibreTV-Network-Candidate\`
源码基线：远端分支 head `154b65cd1fa309616756ab934458e14b7f7b76fa`（未改一行源码，全部为外部配置 + 构建产物）

> 结论先行：**NO-GO**。本轮在单台 Windows 服务器上真实跑通了「Next.js Standalone → OpenResty → Cloudflare Quick Tunnel → 公网 HTTPS」四层链路，页面与静态资源真实 200；但 TMDB 桥接在该运行时失败（trending 502、configuration 503），浏览器三级缓存、首页轻量化、Watchdog 守护未落地，现有 Pages 入口改指新后端需要 Cloudflare 账户写权限（本机无 token），三网/真机/Lighthouse/72h 全部 BLOCKED。

---

## 一、候选架构与实测状态

```
用户浏览器 (iPhone/iPad/桌面)
   │  HTTPS
   ▼
[现状] Cloudflare Pages  https://libretv-ipad-preview-proxy.pages.dev   ← 仍指向旧 Pages Function → 预览 Worker（本轮未改）
[候选] Cloudflare 边缘 (Quick Tunnel, *.trycloudflare.com)               ← 实测 200，非具名隧道、URL 随进程变化
   │  QUIC（fra22）
   ▼
OpenResty 1.9.15.1 (Windows, 127.0.0.1:18111)                            ← 实测 200，gzip + 静态缓存 + 限流 40r/s
   │  HTTP keepalive
   ▼
Next.js 15.5.28 Standalone (127.0.0.1:18110, DOCKER_BUILD=1)             ← 页面 200；TMDB 桥接 FAIL
```

| 组件 | 版本/来源 | 端口/路径 | 实测 | 局限 |
|---|---|---|---|---|
| LibreTV 源码 | 远端分支 tar.gz，2,200,843 B | `source\LibreTV-feature-libretv-ipad-edition-product` | `npm ci` 699 包 OK，`next build` exit=0 | 官方构建环境为 Node 20/22，本轮 Node 26 可构建但非上游保证 |
| Next Standalone | 由 `DOCKER_BUILD=1` 输出复制 | `standalone\`，127.0.0.1:18110 | `/` 200 15712 B 27 ms；`/ipad-edition` 200 25639 B 18 ms；`x-nextjs-cache: HIT`；`/api/status` 200 | `/api/ipad-edition/trending` 502，`/api/tmdb/configuration` 503 |
| OpenResty | 1.9.15.1-win32 官方 zip（10,145,476 B，sha256 `1D4340C3…9E49`） | `openresty\openresty-1.9.15.1-win32`，127.0.0.1:18111 | `/healthz` 200；`/` 27 ms；CSS 200 96831 B，openresty 本地缓存 4 ms | 官方 Windows 二进制停在 1.9.15.1（2017，nginx 1.9.15），无官方 Windows 新版本，生产使用建议 Linux 版 OpenResty |
| cloudflared | 2026.12.2，56,006,800 B | `cloudflared\cloudflared.exe`，Quick Tunnel → 18111 | 公网 `/` 200 15712 B ttfb 2.48 s；`/ipad-edition` 200 25639 B ttfb 1.39 s；`/api/status` 200 242 B ttfb 1.26 s；响应头 `CF-Ray …-FRA`、`Server: cloudflare` | 快速隧道：非具名、URL 随机、无 SLA；本机无 Cloudflare API token，账户 zones=0，无法建具名隧道绑定现有域名 |

公网隧道地址（临时）：`https://rob-comfort-gorgeous-serving.trycloudflare.com`

---

## 二、P01–P12 逐项判定

| 项 | 内容 | 判定 | 真实证据 / 阻塞原因 |
|---|---|---|---|
| P01 | 现状审计 | PARTIAL | 公网出口 IP `185.213.240.81`（本机运行 sing-box/xray/clash-verge/ngrok，疑似代理出口，**非**国内直出）；无 git / `.cloudflared` / `.wrangler` / `CLOUDFLARE_*` 环境变量；已占用端口 18080–18082/18801/19222/8080/4040/27991；Node 在 `C:\Program Files\nodejs` v26.14.0，PATH 中另有沙箱 Node v22.23.2；未核阿里云实例计费/带宽/备案与 Cloudflare 账户域名（无凭据） |
| P02 | 独立后端 Standalone | PARTIAL | 构建日志 `evidence\p02-build.log`；`/`、`/ipad-edition`、`/api/status` 200；**TMDB 桥接 FAIL**：无原生 `TMDB_API_KEY/READ_ACCESS_TOKEN`，`bridgeTmdbResponse` 经 `fetchUpstream`（`src\lib\ssrf.ts` DNS 预检 + 连接期 IP 校验）访问 `libretv-ipad-preview-proxy.pages.dev` 在 standalone 进程内超时/失败（4 s interactive 超时 → trending 502 熔断 0.02 s；configuration 6.09 s 后 503 `TMDB_NOT_CONFIGURED`）。同一主机 curl 直连 pages.dev trending 200（ttfb 4.65 s、total 5.53 s），configuration 200 1.50 s；Node 原生 fetch 200 2.63 s。即：非网络不可达，而是桥接在应用内未能在超时内完成。未改源码去放宽超时或绕过 SSRF 校验 |
| P03 | OpenResty 网关 | PARTIAL | 配置 `config\openresty.conf`；`nginx -t` 通过；gzip on、`/_next/static/` 独立 cache zone、`limit_req 40r/s burst=120`、`/healthz` 200、上游 502/503/504 → JSON 503 `OR_PROXY_UNAVAILABLE`；实测本地页面 18–27 ms、CSS 4 ms；**未验证**：限流压测、日志轮转、后端宕机自动恢复 |
| P04 | Cloudflare Tunnel 暴露 | PARTIAL / 条件阻塞 | Quick Tunnel 真实公网 200（经 FRA 边缘）；**具名隧道 + 现有域名无法完成**：本机无 Cloudflare API token、无 `cert.pem`、账户 zones=0。且公网出口为代理 IP，TTFB 1.3–2.5 s，高于 P12 的 500 ms 阈值 |
| P05 | 现有 Pages 入口改指新后端 | **BLOCKED** | 需要 Cloudflare 账户写权限（Pages 项目 / Worker 路由 / KV 绑定）部署修改，本机无 `CLOUDFLARE_API_TOKEN`、无 wrangler 登录。入口 `https://libretv-ipad-preview-proxy.pages.dev` 现状复测：`/` 200 15577 B 1.52 s、`/ipad-edition` 200 25024 B ttfb 1.04 s、`/api/ipad-edition/trending` 200 14888 B ttfb 4.65 s |
| P06 | 阻断 Netlify 运行依赖审计 | PARTIAL | standalone `.next` 构建产物中 `netlify.app` 命中 **0** 个文件；`netlify` 字样命中 13 个文件，均为响应头 `Netlify-Vary`、`Netlify-CDN-Cache-Control`、`x-nf-client-connection-ip` 读取等非必需分支，不产生对外请求；`netlify.toml` 仍在仓库中（未删，遵守不删原 Netlify 项目约束）。未做「断网/删 netlify.toml 后全量功能回归」 |
| P07 | 守护/自恢复/容灾 | **NOT DONE** | 本机无 nssm，未安装 Windows 服务，未配置计划任务 Watchdog；无备用节点。不虚报容灾 |
| P08 | 浏览器三级缓存 Workbox+IndexedDB | **NOT DONE** | 需改前端代码（新增 Service Worker），与「不改源码 / 不改冻结 UI」边界冲突，且未获用户授权改动，未开始 |
| P09 | 首页轻量化 | **NOT DONE** | 同上，属前端产物/代码改动，未开始 |
| P10 | 复用既有成果核对 | PARTIAL | 复用：PR #99 分支、Pages 现有入口、TMDB 桥接协议 `__bridge=tmdb-product-restore-v1`、第四轮 ISR 结论。未复用：第四轮 `ops/` 脚本仅存于 vm 仓库，本机无 git，未取回重跑 |
| P11 | 全站回归 | PARTIAL（仅 HTTP 冒烟） | 已测：`/`、`/ipad-edition`、`/api/status`、`/healthz`、CSS `/_next/static/css/862c9025ba1bc666.css` 200（本地 96831 B / 4 ms；隧道 gzip 18290 B 6.78 s）。**未测**：详情页、搜索、播放器、收藏/历史、游客与管理员、Friday、HLS/AV1/DV/Quality Engine、iPhone/iPad/桌面浏览器回归（详情/搜索/播放均依赖 TMDB，而 standalone 桥接 FAIL） |
| P12 | 最终验收 | **BLOCKED / FAIL** | 未完成三网（电信/联通/移动）真实探针、海外对比、Lighthouse ≥90、72 h 稳定、真机 Safari；本轮测得公网隧道 HTML TTFB 1.39–2.48 s（阈值 ≤500 ms → 不达标）；费用 0（全部使用免费组件与既有资源，无绑卡、无充值） |

证据文件：`C:\ProgramData\LibreTV-Network-Candidate\evidence\p05-p11-http-evidence.json`、`evidence\p02-build.log`；运行日志 `logs\standalone.*`、`logs\openresty-*`、`logs\cloudflared.*`。

---

## 三、关键 HTTP 实测（2026-12-18，单机 curl）

| 入口 | 路径 | HTTP | 字节 | TTFB | 总耗时 |
|---|---|---|---|---|---|
| OpenResty 本地 18111 | `/` | 200 | 15712 | 0.027 s | 0.028 s |
| OpenResty 本地 18111 | `/ipad-edition` | 200 | 25639 | 0.018 s | 0.018 s |
| OpenResty 本地 18111 | `/api/status` | 200 | 242 | 0.015 s | 0.016 s |
| Quick Tunnel 公网 | `/` | 200 | 15712 | 2.48 s | 2.82 s |
| Quick Tunnel 公网 | `/ipad-edition` | 200 | 25639 | 1.39 s | 1.69 s |
| Quick Tunnel 公网 | `/api/status` | 200 | 242 | 1.26 s | 1.26 s |
| 现有 Pages 入口 | `/` | 200 | 15577 | 1.52 s | 1.52 s |
| 现有 Pages 入口 | `/ipad-edition` | 200 | 25024 | 1.04 s | 1.38 s |
| 现有 Pages 入口 | `/api/ipad-edition/trending` | 200 | 14888 | 4.65 s | 5.53 s |
| Standalone 直连 18110 | `/api/ipad-edition/trending` | **502** | 66 | 4.0 s / 0.02 s（熔断后） | — |
| Standalone 直连 18110 | `/api/tmdb/configuration` | **503** | 64 | 6.09 s | — |

说明：`/ipad-edition` 响应头含 `x-nextjs-cache: HIT`、`Cache-Control: s-maxage=900, stale-while-revalidate=31535100`，来自 standalone 自带 ISR 文件缓存；页面字节数本地 25639 与现有 Pages 入口 25024 不同（构建 buildId 不同导致内联脚本长度差），非内容缺失。

## 四、费用核查

| 项目 | 计费 | 本轮费用 |
|---|---|---|
| Next Standalone / OpenResty / cloudflared | 自托管 | 0 |
| Cloudflare Quick Tunnel | 免费，无 SLA | 0 |
| Cloudflare Pages / Workers / KV | 既有免费套餐，本轮未新增写入 | 0 |
| 域名 / R2 / 付费服务 / 绑卡 | 未发生 | 0 |

## 五、最终判定

**NO-GO**。原因按优先级：

1. **P02 TMDB 数据面 FAIL**：standalone 无原生 TMDB 凭据时，桥接在本机运行时内超时，导致 trending 502、configuration 503，详情/搜索/海报链路均不可用。可选修复：提供原生 `TMDB_API_READ_ACCESS_TOKEN`（需用户提供）或在云端 Linux（与 Pages 同网络）部署验证桥接。
2. **P05 BLOCKED**：现有 Pages 入口切到新后端需 Cloudflare 账户写权限（`CLOUDFLARE_API_TOKEN` 或用户授权在 Actions 中执行），本机无凭据。
3. **P04/P12 性能 FAIL**：Quick Tunnel 经 FRA 边缘 TTFB 1.3–2.5 s，且本机出口为代理 IP（`185.213.240.81`），不满足 HTML TTFB ≤500 ms 与国内直连要求；具名隧道 + 自有域名需用户提供域名与账户权限。
4. **P07/P08/P09 NOT DONE**：守护、Workbox/IndexedDB、首页轻量化未落地，其中 P08/P09 需用户授权改前端代码。
5. **P12 外部环境 BLOCKED**：大陆三网探针、实体 iPhone/iPad Safari、Lighthouse、72 h 稳定观察未取得真实环境。

## 六、需要用户决策的事项

1. 是否提供 Cloudflare API Token（Pages/Workers 编辑权限）或将新后端切换纳入 GitHub Actions 工作流，以完成 P05。
2. 是否允许为 P02 提供原生 TMDB 只读凭据（或接受在 Linux 环境重跑桥接验证）。
3. 是否授权修改前端代码以落地 P08（Service Worker + IndexedDB 三级缓存）与 P09（首页轻量化）——当前受「不改源码/不改冻结 UI」边界限制。
4. 是否提供大陆三网探针与实体 iPhone/iPad 测试条件。

整体维持 **NO-GO**，等待用户最终授权。
