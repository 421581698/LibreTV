import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const watch = source('src/app/watch/page.tsx');
const player = source('src/components/player-shell.tsx');
const actions = source('src/components/ipad-edition/CinemaPlaybackActions.tsx');
const css = source('src/app/ipad-edition/cinema-v4.css');

describe('PR #99 locked compact audiovisual panel', () => {
  it('stays a narrow, dark right-side overlay without resizing video', () => {
    expect(css).toContain('width: clamp(300px,35%,440px)');
    expect(css).toContain('background: linear-gradient(90deg,rgba(14,15,19,.88),rgba(10,11,15,.95))');
    expect(css).toContain('backdrop-filter: none; -webkit-backdrop-filter: none; overflow-y: auto');
    expect(css).toContain('width:min(100%,340px)');
    expect(css).toContain('Video remains an unfiltered, object-fit:contain media surface.');
  });

  it('orders source-evidenced Vision, full-width 4K, compact tiers, then sound', () => {
    const vision = player.indexOf('className="cinema-av-vision"');
    const tiers = player.indexOf('className="grid grid-cols-3 gap-1.5"', vision);
    const sound = player.indexOf('className="cinema-av-enhancements"', tiers);
    expect(vision).toBeGreaterThan(0);
    expect(tiers).toBeGreaterThan(vision);
    expect(sound).toBeGreaterThan(tiers);
    expect(player).toContain("cinemaMode && value === '4k' ? 'col-span-3 '");
    expect(player).toContain("['1080', '1080P']");
    expect(player).toContain("['720', '720P']");
    expect(player).toContain("['auto', '智能']");
    expect(player).toContain('浏览器原生音轨 · 不做 DSP 处理');
    expect(css).toContain('grid-column: 1 / -1;');
    expect(css).toContain('height: 48px;');
    expect(css).toContain('min-height: 44px;');
  });

  it('makes rate and AV sheets mutually exclusive on the existing player', () => {
    expect(watch).toContain('rateOpen={cinemaRateOpen && !cinemaPanel && !showPlayerPanel && !cinemaMoreOpen && !cinemaLocked}');
    expect(watch).toContain('if (open) { setCinemaPanel(null); setShowPlayerPanel(false); setCinemaMoreOpen(false); }');
    expect(watch).toContain("onQuality={() => { setCinemaCastOpen(false); setCinemaRateOpen(false);");
    expect(actions).toContain('{rateOpen && !locked && !panel &&');
  });

  it('uses a brief silver Dolby selection transition, with reduced-motion opt-out', () => {
    expect(css).toContain('rgba(227,231,238,.24)');
    expect(css).toContain('animation: cinema-dolby-select-in 220ms ease-out both;');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('animation: none;');
    expect(player).toContain('<strong>Dolby Vision</strong>');
    expect(player).toContain('<strong>Dolby Atmos</strong>');
    expect(player).toContain('HRTF 虚拟空间音频 · 非 Dolby Atmos');
  });
  it('keeps the play button between skip controls and excludes next episode from centering', () => {
    const start=watch.indexOf('<div className="cinema-center-controls"');
    const end=watch.indexOf('</div>',start);
    const segment=watch.slice(start,end);
    expect(segment.indexOf('aria-label="后退 10 秒"')).toBeLessThan(segment.indexOf('aria-label={isPlaying'));
    expect(segment.indexOf('aria-label={isPlaying')).toBeLessThan(segment.indexOf('aria-label="前进 10 秒"'));
    expect(css).toContain('transform: translate(-50%,-50%);');
    expect(css).toContain('.cinema-next-control');
  });
  it('renders a bounded more menu without stretching its parent glass shell', () => {
    expect(css).toContain('.watch-topbar.netflix-watch-overlay-topbar');
    expect(css).toContain('.cinema-v10-more-wrap {');
    expect(css).toContain('width: 178px;');
    expect(watch).toContain('data-cinema-menu-root="true"');
  });
  it('keeps unsupported Dolby labels visible but does not route to SDR/PCM impostors', () => {
    expect(player).toContain('<strong>Dolby Vision</strong>');
    expect(player).toContain('<strong>Dolby Atmos</strong>');
    expect(player).toContain('不会用 SDR 增强冒充杜比视界');
    expect(player).toContain('不会以 PCM 音效冒充 Dolby Atmos');
  });

});

describe('PR #99 third-stage frozen audiovisual safeguards', () => {
  it('keeps all four visual tier slots while disabling unsupported renditions', () => {
    expect(player).toContain('canSelectCinemaQuality(value, qualityControlMode, availableQualityHeights, actualQualityHeight)');
    expect(player).toContain('disabled={cinemaMode && !canSelectCinemaQuality');
    expect(player).not.toContain(')).filter(([value]) => !cinemaMode');
    expect(css).toContain('.cinema-av-options > .grid > button:disabled');
  });
  it('never claims Dolby Atmos or Dolby Vision output merely from a codec declaration', () => {
    expect(player).toContain('aria-pressed={false} data-dolby-audio-requested={currentDolbyChoice.audio}');
    expect(player).toContain('aria-pressed={false} data-dolby-native-path-requested={currentDolbyChoice.vision}');
    expect(player).toContain('if (!declaredDolby) {');
  });
  it('restores the previous verified HLS audio track rather than merely stopping DSP', () => {
    expect(player).toContain('preDolbyAudioTrackRef.current = { url, index: beforeAudioIndex }');
    expect(player).toContain('if (!restorePreDolbyHlsTrack()) return;');
    expect(player).toContain('Safari 原生音轨由系统管理');
  });
  it('never renders full-video startup animations above the open compact AV panel', () => {
    expect(player).toContain('cinemaStartup && !cinemaPanel && <CinemaStartupOverlay');
    expect(player).toContain("if (cinemaMode && cinemaPanel === 'quality') return;");
    expect(css).toContain('backdrop-filter: none');
  });
});
