/** Only use Alt+Arrow episode navigation when no editor or modal owns keys. */
export type WatchEpisodeShortcutEvent = Pick<
  KeyboardEvent,
  'altKey' | 'ctrlKey' | 'metaKey' | 'defaultPrevented' | 'repeat' | 'target'
>;

export function shouldHandleWatchEpisodeShortcut(
  event: WatchEpisodeShortcutEvent,
  hasOpenPanel: boolean,
): boolean {
  if (hasOpenPanel || !event.altKey || event.ctrlKey || event.metaKey ||
      event.defaultPrevented || event.repeat) return false;
  const target = event.target;
  if (target && typeof (target as Element).closest === 'function') {
    const element = target as Element;
    if ((element as HTMLElement).isContentEditable ||
        element.closest('input, textarea, select, [contenteditable], [role="dialog"], [role="listbox"]')) {
      return false;
    }
  }
  return true;
}
