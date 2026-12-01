/** Unambiguous resource identity independent of separators inside a source or video ID. */
export function historyIdFor(sourceKey: string, vodId: string): string {
  return JSON.stringify([sourceKey, vodId]);
}

/** Include an integer episode index so distinct entries cannot collide. */
export function progressIdFor(sourceKey: string, vodId: string, episodeIndex: number): string {
  return JSON.stringify([sourceKey, vodId, episodeIndex]);
}

/** Dexie prefix for all episodes of exactly one source/movie identity. */
export function progressPrefixFor(sourceKey: string, vodId: string): string {
  return JSON.stringify([sourceKey, vodId]).slice(0, -1) + ',';
}

/** Parse a canonical key; never guess episode numbers by splitting IDs. */
export function progressEpisodeIndexFor(key: string, sourceKey: string, vodId: string): number | null {
  try {
    const tuple: unknown = JSON.parse(key);
    if (!Array.isArray(tuple) || tuple.length !== 3 ||
        tuple[0] !== sourceKey || tuple[1] !== vodId ||
        !Number.isSafeInteger(tuple[2]) || tuple[2] < 0) return null;
    return tuple[2] as number;
  } catch {
    return null;
  }
}
