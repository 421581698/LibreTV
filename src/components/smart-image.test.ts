import * as React from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SmartImage } from './smart-image';

beforeAll(() => {
  // Vitest's default TSX transform uses the classic JSX runtime in this repo.
  // The production Next.js compiler uses the automatic runtime.
  vi.stubGlobal('React', React);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('SmartImage network loading hints', () => {
  it('passes an explicit high fetch priority to the first-screen image', () => {
    const html = renderToStaticMarkup(React.createElement(SmartImage, {
      url: 'https://images.example.test/hero.jpg',
      mode: 'direct',
      alt: 'Homepage hero',
      loading: 'eager',
      fetchPriority: 'high',
    }));

    expect(html).toContain('fetchPriority="high"');
    expect(html).toContain('loading="eager"');
    expect(html).toContain('decoding="async"');
  });

  it('keeps ordinary images lazy and does not force a fetch priority', () => {
    const html = renderToStaticMarkup(React.createElement(SmartImage, {
      url: 'https://images.example.test/poster.jpg',
      mode: 'direct',
      alt: 'Poster',
    }));

    expect(html).toContain('loading="lazy"');
    expect(html).not.toContain('fetchpriority=');
  });
});
