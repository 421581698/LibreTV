import { describe, expect, it } from 'vitest';
import { computeCanBrowse } from './auth';

/**
 * 公开浏览模式免验证码回归测试（ported from PR #123）。
 *
 * 背景：/api/status 在 PUBLIC_BROWSE_MODE=true 时返回 verified=false（匿名访客），
 * 旧代码把 verified 当作渲染门槛，导致 watch/live 页永远停在"等待访问验证"。
 * canBrowse = verified || publicBrowseMode 修复此问题，同时保留管理员会话。
 */
describe('computeCanBrowse — public browsing must not require verification', () => {
  it('allows anonymous guest in public browse mode (verified=false)', () => {
    // 线上 Deploy Preview 的真实状态：publicBrowseMode=true, verified=false
    expect(computeCanBrowse(false, true)).toBe(true);
  });

  it('allows authenticated admin session even outside public mode', () => {
    expect(computeCanBrowse(true, false)).toBe(true);
  });

  it('allows authenticated admin in public mode', () => {
    expect(computeCanBrowse(true, true)).toBe(true);
  });

  it('blocks private mode with no verified session', () => {
    // 非公开模式且未登录：仍需验证，保护私有部署
    expect(computeCanBrowse(false, false)).toBe(false);
  });
});
