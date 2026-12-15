export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatRelativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  if (diff < 604_800_000) return `${Math.floor(diff / 86_400_000)}天前`;
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 停用时长的可读文案：不足 1 小时按分钟，超过按小时（按剩余时间展示时向上取整） */
export function formatDisableTtl(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return minutes >= 60 ? `${Math.round(minutes / 60)} 小时` : `${minutes} 分钟`;
}

/** Only official Douban image subdomains may use Douban-specific URL variants and mirrors. */
export function isDoubanImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /^img\d+\.doubanio\.com$/i.test(url.hostname);
  } catch {
    return false;
  }
}

/**
 * 封面图加载地址：direct 直连 / proxy 内置代理 / custom 自定义模板（{url} 占位符或直接拼接）。
 * 默认 proxy（内置代理），规避豆瓣防盗链与部分采集站图床直连失败。
 * 代理走查询串形式（/api/media-proxy?url=…）：路径里的 %2F 会被 EdgeOne 等网关
 * 在路由匹配前解码成 /，查询串不受影响，全平台行为一致。
 */
export function buildImageUrl(
  url: string | undefined,
  mode: 'direct' | 'proxy' | 'custom',
  customTemplate: string
): string | undefined {
  if (!url) return undefined;
  if (mode === 'proxy') return `/api/media-proxy?url=${encodeURIComponent(url)}`;
  if (mode === 'custom' && customTemplate) {
    return customTemplate.includes('{url}')
      ? customTemplate.replace('{url}', encodeURIComponent(url))
      : customTemplate + encodeURIComponent(url);
  }
  return url;
}

/**
 * 封面图降级候选链。豆瓣高清路径与公共镜像严格限制在官方 imgN.doubanio.com
 * HTTPS 主机；其他图片来源只使用原始地址和站内代理，避免误改第三方 URL。
 */
export function buildImageCandidates(
  url: string | undefined,
  mode: 'direct' | 'proxy' | 'custom',
  customTemplate: string
): string[] {
  if (!url) return [];
  const isDouban = isDoubanImageUrl(url);
  const preferredUrl = isDouban
    ? url.split('/s_ratio_poster/').join('/l_ratio_poster/')
    : url;
  if (mode === 'custom') {
    const custom = buildImageUrl(url, mode, customTemplate);
    return custom ? [custom] : [];
  }

  const urls = [...new Set([preferredUrl, url])];
  const mirrors = (source: string) => {
    if (!isDoubanImageUrl(source)) return [];
    return [
      source.replace(/^https:\/\/img\d+\.doubanio\.com/i, 'https://img.doubanio.cmliussss.net'),
      source.replace(/^https:\/\/img\d+\.doubanio\.com/i, 'https://img.doubanio.cmliussss.com'),
    ];
  };
  const mirrorUrls = urls.flatMap(mirrors);
  // PR #123 最终版：三网实测通过的 cmliussss 镜像必须排在最前，避免大陆网络
  // 先等 imgN.doubanio.com 直连超时/418，再回退；proxy 模式同样先用镜像，
  // 减少跨境回源与 Netlify 出口流量。镜像均经过 isDoubanImageUrl 严格域名校验。
  if (mode === 'proxy') {
    return [...new Set([
      ...mirrorUrls,
      ...urls.map((source) => buildImageUrl(source, mode, customTemplate)),
      url,
    ].filter((candidate): candidate is string => Boolean(candidate)))];
  }
  return [...new Set([
    ...mirrorUrls,
    ...urls,
    ...urls.map((source) => `/api/media-proxy?url=${encodeURIComponent(source)}`),
  ])];
}

export function validateSourceUrl(url: string): boolean {
  return /^https?:\/\/.+/.test(url);
}

/** 取 hostname 作为名称兜底；地址非法时原样返回 */
export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** 为分享链接等场景构造观看页 URL */
export function buildWatchUrl(params: {
  sourceKey: string;
  vodId?: string;
  index?: number;
  title?: string;
  episodeUrl?: string;
  sourceUrl?: string;
  detail?: string;
}): string {
  const sp = new URLSearchParams();
  sp.set('source', params.sourceKey);
  if (params.vodId) sp.set('id', params.vodId);
  if (typeof params.index === 'number') sp.set('index', String(params.index));
  if (params.title) sp.set('title', params.title);
  if (params.episodeUrl) sp.set('url', params.episodeUrl);
  if (params.sourceUrl) sp.set('sourceUrl', params.sourceUrl);
  if (params.detail) sp.set('detail', params.detail);
  return `/watch?${sp.toString()}`;
}
