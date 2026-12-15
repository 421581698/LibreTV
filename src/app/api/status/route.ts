import { NextResponse } from 'next/server';
import { isAuthDisabled, isPasswordConfigured, isPublicBrowseMode, sessionFromCookieHeader } from '@/lib/auth';
import { getEnvSources } from '@/lib/env-sources';
import { getEnvLiveSources } from '@/lib/env-live-sources';
import { getEnvSubscriptions } from '@/lib/env-subscriptions';
import { getEnvRecommendSource } from '@/lib/env-recommend-source';
import { getEnvImageMode } from '@/lib/env-image-mode';

export const runtime = 'nodejs';

/** 站点状态：客户端据此决定是否弹出登录框 / 提示管理员配置密码，并获取预置采集站与预置直播源 */
export async function GET(req: Request) {
  const authDisabled = isAuthDisabled();
  const publicBrowseMode = isPublicBrowseMode();
  const passwordRequired = !publicBrowseMode && isPasswordConfigured();
  // In public-browse mode the legacy Preview-wide AUTH_DISABLED flag must not
  // authenticate anonymous guests. A real password session still unlocks the
  // administrator's private deployment presets after refresh.
  const sessionVerified = isPasswordConfigured() && sessionFromCookieHeader(req.headers.get('cookie'));
  const verified = publicBrowseMode ? sessionVerified : authDisabled || sessionVerified;
  return NextResponse.json({
    passwordRequired,
    publicBrowseMode,
    verified,
    // Public browsing does not require guests to log in, but admins need a visible login path.
    adminPasswordConfigured: isPasswordConfigured(),
    // 构建时由 next.config.ts 从 package.json 注入
    version: process.env.APP_VERSION || 'dev',
    // 部署者通过 DEFAULT_SOURCES 预置的采集站
    defaultSources: verified ? getEnvSources() : [],
    // 部署者通过 DEFAULT_LIVE_SOURCES 预置的直播源（M3U 订阅）
    defaultLiveSources: verified ? getEnvLiveSources() : [],
    // 部署者通过 DEFAULT_SUBSCRIPTIONS 预置的 SourceList 订阅链接
    defaultSubscriptions: verified ? getEnvSubscriptions() : [],
    // 部署者通过 DEFAULT_RECOMMEND_SOURCE 指定的首页推荐数据源默认值（未配置时为 null）
    defaultRecommendSource: verified ? getEnvRecommendSource() ?? null : null,
    // 部署者通过 DEFAULT_IMAGE_MODE 指定的封面图加载方式默认值（未配置时为 null）
    defaultImageMode: verified ? getEnvImageMode() ?? null : null,
  }, {
    // Per-session auth state and presets must never be shared by a CDN cache.
    headers: { 'Cache-Control': 'no-store' },
  });
}
