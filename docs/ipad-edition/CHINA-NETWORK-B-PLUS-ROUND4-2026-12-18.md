# LibreTV PR #99 — 第四轮专项缺陷修复与真实验收

日期：2026-12-18（UTC）｜分支 `feature/libretv-ipad-edition-product`（PR #99 保持 Draft，未合并、未动 main）
范围：T01–T07｜新增费用：0｜入口：`https://libretv-ipad-preview-proxy.pages.dev`

## 结论一览

| 项 | 判定 | 依据 |
| --- | --- | --- |
| T01 ISR 精准定位 | **PASS** | 用字节同一性锁定唯一 KV 键，不再抽样 |
| T02 ISR 严格再生 | **PASS** | 同 buildId、同键、真实过期、200 响应、lastModified 前进 909 555 ms |
| T03 Pages 透明反代一致性 | **PASS** | 6 条路由全 200，5 条字节一致，1 条动态数据可解释差异 |
| T04 Netlify CI 修复 | **BLOCKED** | 站点层 503 `usage_exceeded`，免费额度耗尽，修复需付费 |
| T05 72 小时观察 | **BLOCKED** | 探针已就绪，但 GitHub 定时任务只在默认分支生效，main 冻结 |
| T06 三网 + 真机 | **BLOCKED** | 无大陆三网探针、无真机 |
| T07 回归与交付 | **部分 PASS** | 证据全部落盘；全量 CI 以本次推送为准 |

**总判定：NO-GO**（T02 这条长期堵点已真闭合，剩余三项属外部资源阻塞）

## T01 精准定位：页面级 ISR 的 KV 键

先读源码确认键的构造，再挑键：

- `computeCacheKey` = `<prefix>/<buildId>/<sha256(rawKey)>.<cacheType>`（`@opennextjs/cloudflare/dist/api/overrides/internal.js`）。
- 页面/路由条目 `cacheType = "cache"`，Fetch Cache 为 `"fetch"`，构建期预渲染为 `"prerender"`（`KVIncrementalCache.get/set`）。

第一版按路径猜键（`/ipad-edition`、`.rsc`、`.html`、`/index`、`/`、`/settings`）在当前 build 下**全部不存在** → 判定 FAIL，说明 app router 的 rawKey 不是裸路径，继续猜只是换一种随机。第二版改成**字节同一性**：读该 build 下全部 137 条增量条目（0 读取错误），把每条 `value.html` 的 sha256 与真实响应体比对。

- 命中：`ipad-preview-2026-12/<buildId>/e725cc94bbddcbf9f930b69b69491eaa001297dff5c7068550cfec6d2c15f7cc.cache`
- `value.type = app`，`revalidate = 900`，`html` 25 024 B，与线上响应体 sha256 完全相同。
- 同 build 下 152 键全部为 `.cache`（`.prerender` / `.fetch` 计数为 0），即页面与 API 数据都走增量缓存层，没有第二套缓存混入。

## T02 严格再生：完整证据链

同一 build `vSzWOVK00JutRs-P682LK`、同一键，等它自然过期（脚本内最多等 1200 s，未触碰 900 s 业务策略）：

1. 请求前条目年龄 **909.7 s**（> 900 s，已过期），`last_modified_before = 1797560256856`。
2. 请求 `/ipad-edition` → **200**，25 024 B，`cache-control: s-maxage=1, stale-while-revalidate=2592000`（新鲜度被重置到 1 s）。
3. 第一次轮询（20 s 后）该键 `lastModified = 1797561166411`，**前进 909 555 ms**，`revalidate` 仍为 **900**（未被测试篡改）。

即“过期 → 请求 → 重渲染 → 同键回写”闭环成立。前几轮为什么总是 false：run=4/5 被窗口内新 buildId 污染；run=6/7 取的是最新 12 个键，新写入的那批没被采到；v1 猜错 rawKey；v2 只盯一条副本（同内容副本不止一条，先命中后即 break）。这些都按“误判来源”逐条修掉，没有放宽判据。

证据：`ops/isr-cache/page-key-match.json`、`ops/isr-cache/page-key-match.log`、`ops/isr-cache/page-key.json`、`ops/isr-cache/page-cycle.jsonl`。

## T03 透明反代一致性

同一台 runner 同时打入口与 Worker 源站，逐条比对（`ops/entry-parity/latest.json`）：

| 路由 | 入口 | 源站 | 字节一致 |
| --- | --- | --- | --- |
| `/` | 200 / 15 577 B / 727 ms | 200 / 15 577 B | 是 |
| `/ipad-edition` | 200 / 25 024 B / 675 ms | 200 / 25 024 B | 是 |
| `/api/ipad-edition/trending` | 200 / 14 905 B / 611 ms | 200 / 14 905 B | sha 不同（实时 TMDB 数据，两次抓取内容不同，长度相同） |
| `/api/tmdb/discover?type=movie&page=1` | 200 / 5 677 B / 118 ms | 200 / 5 677 B | 是 |
| `/_next/static/css/862c9025ba1bc666.css` | 200 / 96 831 B | 200 / 96 831 B | 是 |
| `/?utm_source=parity&page=2` | 200 / 15 577 B | 200 / 15 577 B | 是（查询参数被原样透传，不影响结果） |

`/ipad-edition/`（尾斜杠）两侧同为 200、无 301/302 分叉，重定向行为一致；响应头带 `x-libretv-entry: pages-dev-proxy`，确认经反代但未改写内容。

## T04 Netlify：根因确认为额度，不是配置

- `https://libretv-ujes.netlify.app/ipad-edition` 连续两次 **HTTP/2 503**，`server: Netlify`，响应体 `{"error":"usage_exceeded","message":"Usage exceeded"}`，带 `x-nf-request-id`（`01MA3EMCPEBG29G6V8F46F8TRB` / `01MA3EMDD5W95C05RVHKWCNRGY`）。
- 站点级 503 说明是账户用量封顶，任何构建参数、缓存头或 Next 版本调整都无效；解除需要升级套餐（违反零新增付费）。
- 完整工作流日志需要 Netlify 控制台或 GitHub Actions 读取权限，本地与当前连接器都不具备 → 该子项 **BLOCKED**，不以“看过日志”冒领结论。

## T05 72 小时观察：探针就绪，触发条件被边界卡死

`scripts/uptime-probe.mjs`（每轮 5 个目标：`/`、`/ipad-edition`、两个 API、CSS，追写 JSONL，输出每目标可用率与 P95）与 `.github/workflows/uptime-watch.yml`（`*/15 * * * *`）已推送（`62f13ec`）。

阻塞原因：GitHub 的 `schedule` 只从**默认分支**取工作流定义，本仓库默认分支是 `main`，而“不修改 main”是硬边界；`workflow_dispatch` 只能手动，无法无人值守跑满 288 轮。所以 72 h 观察**未起算**，不以短时测试冒充。

## T06 三网与真机

- 中国移动/联通/电信：check-host.net 的 61 个节点中中国节点为 0（最近为 HK/JP/SG/KR），20 节点全 200 只能代表境外可达 → **BLOCKED**。
- 实体 iPhone / iPad Safari、真实片源播放：无设备 → **BLOCKED**，不虚构截图。

## T07 交付物与边界

- 本轮新增/更新：`scripts/isr-page-key-verify.py`、`scripts/isr-page-key-match.py`、`.github/workflows/isr-page-key-verify.yml`、`scripts/uptime-probe.mjs`、`.github/workflows/uptime-watch.yml`、`ops/isr-cache/page-key*.json|log`、`ops/entry-parity/latest.json`。
- 未新建分支/PR，未合并，未改 main，未部署生产，未改冻结 UI/UX 与播放器，未放宽任何性能阈值，未新增费用。
- 待用户裁决：① 是否接受 `pages.dev` 子域为正式入口；② 72 h 观察是否授权一次性在 main 上放定时工作流（否则无法无人值守）；③ 三网与真机能否由用户侧提供环境；④ Netlify 是否彻底放弃（当前 503 属账户额度）。
