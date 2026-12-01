# PR #99 · 第三阶段紧凑影音面板校准与验收

日期：2026-12-01。仅在 `feature/libretv-ipad-edition-product`、Draft PR #99 上开发。禁止改动 main、PR #100 或生产环境，禁止自动合并。

## 设计基线（冻结不变）

- 右侧响应式约 35% 宽、暗色轻量半透明玻璃、银白高光；不得加入绿色高亮
- 画质与音效共用紧凑面板：Dolby Vision 一整行，4K HDR（仅在片源确实声明 HDR 的 4K 档位时这样标记）一整行，1080P / 720P / 智能三列；音效部分 Dolby Atmos 一整行，空间音频 / 原声两列
- 44–48px 可触控卡片；不缩放视频、不在面板中渲染 Canvas 动画、全屏启动特效、实时 SVG 折射或模糊
- 真实能力优先于商标：HDR10/HLG 不能冒充 Dolby Vision；Dolby 编码音轨不能冒充已验证 Atmos 对象声音或实际扬声器输出；空间音频为 HRTF 虚拟输出而非 Atmos
- 保持手动固定画质，不在弱网时静默降档。Safari 原生 HLS 无固定码率锁定 API 时禁用固定档位；没有证据时不得点亮

## P3.1–P3.6 源码核查与修复

- `player-shell.tsx`：所有固定画质位置始终可见，但仅真实 HLS rendition/单文件已解码尺寸匹配时才能选择；原生 Safari HLS 只允许智能，未验证项目为禁用状态
- `player-quality.ts`：抽出纯函数 `canSelectCinemaQuality`，校验 4K/1080P/720P/智能真实证据，测试弱网下“手动画质不变”
- Dolby Vision 卡拒绝仅有 PQ/HLG、无 DV codec declaration 的片源；Dolby 图标不把已请求的原生通路误画成已证实设备输出
- Atmos 卡片不把普通 AC-3/E-AC-3 的音轨选择误画成已证实 Atmos 对象渲染；HRTF 空间音频与原声切换沿用原有处理和回退
- HLS Dolby 音轨切换前记录当前音轨索引；选择“原声”时优先恢复该同源音轨，失败保持原状并提示；Safari 原生音轨不可由网页指定时不冒充恢复成功
- 打开紧凑 AV 面板时抑制全视频启动动画；面板 Blur 保持关闭，停止新增动效。播放器仍使用原来的单实例视频元素
- `cinema-v4.css`：保留原布局、禁用态采用不误导的银灰、不加入新玻璃引擎或绿色

## P3.5–P3.8 自动回归与 Preview 证据

- `src/lib/player-quality.test.ts`：纯函数验证固定档位不存在时不允许选择、原生 HLS 不误称锁定、单文件只用实际解码高度
- `src/components/ipad-edition/cinema-av-panel-contract.test.ts`：冻结布局与真实能力提示的静态校验
- `scripts/ipad-cinema-cms-playwright-smoke.mjs`：真实 Preview 挂载播放页，按横屏/竖屏/分屏 viewport 测量面板 ~35% 比例、完整四个画质位置、三种音效、禁用模糊/动画、视频盒不变
- `scripts/ipad-cinema-preview-effects-playwright-smoke.mjs`：使用浏览器内真实编码的视频/音频来验证虚拟空间音效启动、原声恢复、杜比虚标拒绝，同时确认 AV 面板中无遮挡视频的启动动画
- 独立 Preview Workflow 使用同一提交六组 PR 核心工作流通过作为部署前置条件；运行 Chrome 播放及 Playwright 页面审计，上传报告和截图
- TestSprite CLI 仍只在配置 `TESTSPRITE_API_KEY` 和 `TESTSPRITE_PROJECT_ID` 时真正运行；没有权限/凭据则记录 `NOT RUN`，绝不虚报通过
- 第二阶段基线与第三阶段比较必须使用相同媒体、浏览器、网络、设备和缓存条件。结果从 `artifacts/ipad-visual-audit/real-media/report.json` 的 `performanceBaseline`、浏览器审计与 CI 原始日志读取；缺失则 `PENDING`，不编造首帧、stall、缓存命中或内存数值

## 上阶段 Preview 可复核性能参考（来源：Actions #46635305575）

以下数字来自前一阶段**同一独立 Preview Chrome** 运行日志，原始三段媒体按脚本执行顺序对应。旧脚本误将 DOM 视频节点序列化为 `label: "ref: <Node>"`，本阶段已修复场景名称传参；因此此处顺序是由测试脚本确认，不依赖错误标签。采样窗口只有约 1–2 秒，**不可据此宣称长期零卡顿、设备内存稳定、物理 iPad 首帧性能或者可跨环境直接比较**。

| 受控公开媒体场景 | 观察窗首帧 | 卡顿事件 | 有效缓存探针 | Chrome JS 堆变化 | 解码帧 |
|---|---:|---:|---:|---:|---:|
| Apple fMP4 | 354 ms | 0 | 0 次，命中率无数据 | +24,785,428 B | 90 |
| Mux AES-128 | 281 ms | 1（229.2 ms） | 4 次：0 命中 | -14,070,850 B | 35 |
| Big Buck Bunny | 6 ms | 0 | 0 次，命中率无数据 | -507,784 B | 83 |

比较门槛：本阶段 Preview 必须提供按正确场景标签记录的对应 JSON。只有在同浏览器/同媒体/同网络/同缓存状态条件下才能讨论趋势；内存浏览器估值不是 iPad 进程 RSS。若第三阶段该 HEAD 的浏览器报告未完成，则**新旧对比结果为 PENDING**。

## 验收状态 / 不可替代门槛

该文档是实施内容与证据索引，不把“已提交源码”视为“所有检查已通过”。
1. 完整 Vitest、TypeScript、ESLint、构建、资源播放、HLS、Redis、Scrapling、性能专项和独立 Preview 必须全部达到本阶段**精确 HEAD** success。
2. Chrome viewport 模拟不是 iPad Safari 实机；原生 HLS/HDR、音轨/Atmos 真实设备输出、实体触控/旋转/分屏、真实内存与耗电仍需设备验证。不得冒充完成。
3. 真实设备无 Dolby bitstream 证据则不展示“已验证 Dolby”状态。
4. 仅调整本阶段涉及的 iPad 影音面板与测试，保留 Draft、不触碰生产。
