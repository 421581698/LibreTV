import { db } from '@/lib/db';
import { favoriteIdFor } from '@/lib/favorite-id';
import { catalogueIdFromFavorite } from './catalogue-id';

/**
 * Reconcile older TMDB/Bangumi library labels after authoritative metadata
 * loads. Preserve the saved row, provider ID, poster, source and addedAt.
 * Never rewrite arbitrary CMS favorite names based on fuzzy title similarity.
 */
export async function syncCatalogueFavoriteTitle(
  sourceKey: string, vodId: string, canonicalTitle: string,
): Promise<boolean> {
  if (!catalogueIdFromFavorite(sourceKey, vodId)) return false;
  const title = canonicalTitle.trim();
  if (!title || title.length > 200) return false;
  const id = favoriteIdFor(sourceKey, vodId);
  return db.transaction('rw', db.favorites, async () => {
    const saved = await db.favorites.get(id);
    if (!saved || saved.title === title) return false;
    await db.favorites.update(id, { title });
    return true;
  });
}
