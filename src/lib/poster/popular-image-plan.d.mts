export const POPULAR_IMAGE_LIMIT: number;
export function officialImage(value: unknown): string | null;
export function popularImagePlan(data: unknown): Array<{kind: 'backdrop'|'movie-poster'|'series-poster'|'next-movie-poster';url:string}>;
export function popularImageProxyUrl(url: unknown): string | null;
