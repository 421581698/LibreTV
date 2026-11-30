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
    expect(player).toContain("dolbyVisionFormatReport?.declarations?.length ? 'Dolby Vision 原生优先'");
    expect(player).toContain('HRTF 虚拟空间音频 · 非 Dolby Atmos');
  });
});
