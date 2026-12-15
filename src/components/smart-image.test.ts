import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SmartImage } from './smart-image';

describe('SmartImage network loading hints', () => {
  it('passes an explicit high fetch priority to the first-screen image', () => {
    const html = renderToStaticMarkup(createElement(SmartImage, {
      url: 'https://images.example.test/hero.jpg',
      mode: 'direct',
      alt: 'Homepage hero',
      loading: 'eager',
      fetchPriority: 'high',
    }));

    expect(html).toContain('fetchpriority="high"');
    expect(html).toContain('loading="eager"');
    expect(html).toContain('decoding="async"');
  });

  it('keeps ordinary images lazy and does not force a fetch priority', () => {
    const html = renderToStaticMarkup(createElement(SmartImage, {
      url: 'https://images.example.test/poster.jpg',
      mode: 'direct',
      alt: 'Poster',
    }));

    expect(html).toContain('loading="lazy"');
    expect(html).not.toContain('fetchpriority=');
  });
});
