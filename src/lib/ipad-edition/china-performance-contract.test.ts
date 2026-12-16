import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('China performance route and lazy download contracts', () => {
  it('loads shared watch CSS at the common watch route instead of the root', () => {
    expect(read('src/app/layout.tsx')).not.toContain("import './pr84-watch-mobile-fix.css'");
    expect(read('src/app/watch/page.tsx')).toContain("import '../pr84-watch-mobile-fix.css'");
    expect(read('src/app/ipad-edition/watch/page.tsx')).toContain("from '@/app/watch/page'");
  });
  it('keeps the gesture-bound save picker and resident event listener', () => {
    const manager = read('src/components/download-manager.tsx');
    expect(manager).toContain('window.addEventListener(ADD_TASK_EVENT, onAdd)');
    expect(manager).toContain('await pickSaveTarget(suggestDownloadFilename(detail.title, detail.url))');
    expect(manager).toContain("import('@/lib/m3u8-downloader').then");
    expect(manager).toContain("from '@/lib/download-runtime'");
  });
  it('guards progressive search against obsolete requests and truncated streams', () => {
    const search = read('src/app/ipad-edition/search/page.tsx');
    expect(search).toContain('requireComplete: true');
    expect(search).toContain('onSource: (outcome)');
    expect(search).toContain('currentRequest !== requestId.current || !outcome.ok');
    expect(read('src/lib/client-api.ts')).toContain('requireComplete && !complete');
  });
});
