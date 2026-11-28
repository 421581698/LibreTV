# LibreTV Core V4.0 —真实片源与 iPad Safari 验收

**适用**：PR #99 (`feature/libretv-ipad-edition-product`) 的独立 Preview。不得使用生产环境代替。

## 两种不同证据，严禁混淆

1. **Preview Chromium + 真实公开 HLS 视频**：`scripts/ipad-cinema-live-hls-playwright-smoke.mjs`。在 LibreTV Cinema 页面通过 Apple BipBop fMP4、Mux AES-128，以及 Blender Foundation 授权的短片 *Big Buck Bunny* 的公开 HLS 资源解码视频、检查播放进度与切集。*Big Buck Bunny* 版权所有 © 2008 Blender Foundation，采用 CC BY 3.0（官方许可说明：https://peach.blender.org/about/；播放测试源：https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8）。该流程使用模拟 CMS 元数据，可证明公开授权短片通过实际播放器解码；**不证明真实 CMS 目录映射正确，不等于用户的正式电影资源验收，也不证明 iPad Safari**。
2. **真实 iPad Safari + 已获授权的实际点播影视**：必须由真实 iPad 设备操作并留下可审计证据。不能用 Chromium 的模拟视口或合成视频冒充。不要将播放 URL、Cookie、API Key、登录凭据写入公开报告。

## 真机验收表

在 iPad 的 Safari 打开独立 Preview 的 `/ipad-edition`，使用**获准测试的真实片源**。记录 iPad 型号、iPadOS 版本、Safari、日期、PR 提交 SHA 和源类型（无需披露秘密 URL）。

| 检查 | 实际操作 | 通过要求 |
|---|---|---|
| 主页到详情 | 打开电影、剧集、动漫及综艺条目 | 同一目录 ID 的片名、海报、年份一致；页面不发生地区译名漂移 |
| 资料库 | 收藏、取消收藏、退出再进入 | 收藏身份正确，不丢失原有数据 |
| 开始播放 | 在详情点击「开始播放」 | 先核验身份再播放；实测画面解码、声音、时间轴持续前进 |
| 暂停/继续/Seek | 暂停、恢复、拖动进度 | 控件和底层视频状态一致 |
| 换源 | 在至少两个合法可用 CMS 源间切换 | 不播放不相关影片，保持 Cinema 交互，恢复正确剧集 |
| 连续剧分集 | 切换 1→2→1 | 集数与视频内容匹配，不串集 |
| 字幕与画质 | 切换可用字幕、倍速及画质 | 真实媒体生效；缺少可选轨道要明确说明，不虚报 |
| 横竖屏/旋转/分屏 | 旋转设备、使用分屏 | 海报、视频、字幕、面板不重叠；弹窗可关闭 |
| 后台与回前台 | 切出 Safari 再回来 | 播放控制、进度恢复正常，无异常重复音频 |
| 历史续播 | 播放一段后退出再进入 | 返回对应作品/剧集且进度合理 |
| 异常资源 | 让某一源不可达或返回不同标题 | 正确阻断/有界回退，不把播放成功视为影视身份正确 |

## 证据记录规范

每项标注 `PASS`、`FAIL` 或 `NOT_TESTED`，并关联提交 SHA。至少保存：操作步骤、Safari 控制台错误摘要、匿名化播放状态（readyState、当前时间、视频宽高）、问题截图、已获授权的来源类型、复验结论。真实片源和影片目录 ID 的对应关系必须明确；不能只凭 CMS 标题或可播放判断内容正确。

全部门槛满足后才能把 **「真实电影/剧集播放通过」** 和 **「iPad Safari 真机通过」** 从 `NOT_TESTED` 改成 `PASS`。云端 CI/Preview 通过不得自动改变这两个结论。PR #99 维持 Draft，未经授权不合并、不修改 main、不部署生产。
