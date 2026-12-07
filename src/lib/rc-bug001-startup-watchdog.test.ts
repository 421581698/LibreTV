import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import ts from 'typescript';

// Execute the actual player-shell watchdog closure with controlled media state.
// This is a timer/dispatch regression, not a real browser decoding test.
describe('RC-BUG-001 startup watchdog', () => {
  it('requests recovery when metadata exists but playback never starts', () => {
    const source = ts.createSourceFile('player-shell.tsx',
      readFileSync(new URL('../components/player-shell.tsx', import.meta.url), 'utf8'),
      ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const declarations = new Map<string, string>();
    function visit(node: ts.Node) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
          ['clearMetadataWatchdog', 'armMetadataWatchdog'].includes(node.name.text)) {
        declarations.set(node.name.text, 'const ' + node.getText(source) + ';');
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    expect(declarations.size).toBe(2);
    const js = ts.transpileModule(
      [...declarations.values()].join('\n') + '\nreturn armMetadataWatchdog;',
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    ).outputText;
    const onRequestSwitchSource = vi.fn();
    const setError = vi.fn();
    const metadataWatchdogRef = { current: null };
    const playbackStartedRef = { current: false };
    const playbackConfirmedRef = { current: false };
    const propsRef = { current: { onRequestSwitchSource } };
    const video = { readyState: 1, networkState: 2, error: null,
      paused: false, ended: false, currentTime: 0, videoWidth: 320, videoHeight: 180 };
    vi.useFakeTimers();
    try {
      const arm = new Function('metadataWatchdogRef', 'playbackStartedRef',
        'playbackConfirmedRef', 'propsRef', 'setError', js)(
        metadataWatchdogRef, playbackStartedRef, playbackConfirmedRef, propsRef, setError);
      arm(video, 'https://example.test/authorized.m3u8');
      vi.advanceTimersByTime(30_000);
      expect(onRequestSwitchSource).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
