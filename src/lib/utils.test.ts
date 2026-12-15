import { describe, expect, it } from 'vitest';
import { buildImageCandidates, buildImageUrl, isDoubanImageUrl } from './utils';

describe('buildImageUrl', () => {
  it('proxy 模式走查询串形式（路径形式会被 EdgeOne 等网关归一化破坏）', () => {
    expect(buildImageUrl('https://img3.doubanio.com/a.jpg', 'proxy', '')).toBe(
      '/api/media-proxy?url=' + encodeURIComponent('https://img3.doubanio.com/a.jpg')
    );
  });

  it('direct 与 custom 模式', () => {
    expect(buildImageUrl('https://x.com/a.jpg', 'direct', '')).toBe('https://x.com/a.jpg');
    expect(buildImageUrl('https://x.com/a.jpg', 'custom', 'https://p.example.com/?u=')).toBe(
      'https://p.example.com/?u=' + encodeURIComponent('https://x.com/a.jpg')
    );
    expect(buildImageUrl(undefined, 'proxy', '')).toBeUndefined();
  });
});

describe('buildImageCandidates', () => {
  const DOUBAN = 'https://img3.doubanio.com/view/photo/m/poster.jpg';

  it('direct 模式豆瓣图：直连 → 双镜像 → 内置代理', () => {
    expect(buildImageCandidates(DOUBAN, 'direct', '')).toEqual([
      DOUBAN,
      'https://img.doubanio.cmliussss.net/view/photo/m/poster.jpg',
      'https://img.doubanio.cmliussss.com/view/photo/m/poster.jpg',
      '/api/media-proxy?url=' + encodeURIComponent(DOUBAN),
    ]);
  });

  it('direct 模式非豆瓣图：直连 → 内置代理（无镜像候选）', () => {
    expect(buildImageCandidates('https://bdstatic.com/x.jpg', 'direct', '')).toEqual([
      'https://bdstatic.com/x.jpg',
      '/api/media-proxy?url=' + encodeURIComponent('https://bdstatic.com/x.jpg'),
    ]);
  });

  it('只把官方 HTTPS 豆瓣图片主机识别为豆瓣来源', () => {
    expect(isDoubanImageUrl('https://img3.doubanio.com/a.jpg')).toBe(true);
    expect(isDoubanImageUrl('http://img3.doubanio.com/a.jpg')).toBe(false);
    expect(isDoubanImageUrl('https://evil.doubanio.com/a.jpg')).toBe(false);
    expect(isDoubanImageUrl('https://img3.doubanio.com.evil.test/a.jpg')).toBe(false);
  });

  it('镜像改写不命中 imgN 官方子域时去重，不产生重复候选', () => {
    const cands = buildImageCandidates('https://doubanio.com/a.jpg', 'direct', '');
    expect(new Set(cands).size).toBe(cands.length);
    expect(cands[0]).toBe('https://doubanio.com/a.jpg');
  });

  it('proxy 模式豆瓣图：内置代理 → 双镜像 → 直连（代理故障可回退）', () => {
    expect(buildImageCandidates(DOUBAN, 'proxy', '')).toEqual([
      '/api/media-proxy?url=' + encodeURIComponent(DOUBAN),
      'https://img.doubanio.cmliussss.net/view/photo/m/poster.jpg',
      'https://img.doubanio.cmliussss.com/view/photo/m/poster.jpg',
      DOUBAN,
    ]);
  });

  it('proxy 模式非豆瓣图：内置代理 → 直连', () => {
    expect(buildImageCandidates('https://bdstatic.com/x.jpg', 'proxy', '')).toEqual([
      '/api/media-proxy?url=' + encodeURIComponent('https://bdstatic.com/x.jpg'),
      'https://bdstatic.com/x.jpg',
    ]);
  });

  it('豆瓣标准小海报优先升级为 l_ratio_poster 高清图，并保留原图回退', () => {
    const small = 'https://img3.doubanio.com/view/photo/s_ratio_poster/public/p123.jpg';
    const large = 'https://img3.doubanio.com/view/photo/l_ratio_poster/public/p123.jpg';
    expect(buildImageCandidates(small, 'direct', '')).toEqual([
      large,
      small,
      'https://img.doubanio.cmliussss.net/view/photo/l_ratio_poster/public/p123.jpg',
      'https://img.doubanio.cmliussss.com/view/photo/l_ratio_poster/public/p123.jpg',
      'https://img.doubanio.cmliussss.net/view/photo/s_ratio_poster/public/p123.jpg',
      'https://img.doubanio.cmliussss.com/view/photo/s_ratio_poster/public/p123.jpg',
      '/api/media-proxy?url=' + encodeURIComponent(large),
      '/api/media-proxy?url=' + encodeURIComponent(small),
    ]);
  });

  it('第三方 URL 即使包含豆瓣比例路径也不会被改写或发送到豆瓣镜像', () => {
    const thirdParty = 'https://cdn.example/view/photo/s_ratio_poster/poster.jpg';
    expect(buildImageCandidates(thirdParty, 'direct', '')).toEqual([
      thirdParty,
      '/api/media-proxy?url=' + encodeURIComponent(thirdParty),
    ]);
  });

  it('custom 模式为单一候选（模板错误显式暴露，不静默回退）', () => {
    expect(buildImageCandidates(DOUBAN, 'custom', 'https://p.example.com/?u=')).toHaveLength(1);
    expect(buildImageCandidates(undefined, 'direct', '')).toEqual([]);
  });
});
