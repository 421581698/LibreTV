/** Local source registry: CMS API response is not proof of media playback. */
export interface CinemaRouteDescriptor {
  readonly sourceKey: string;
  readonly resourceId: string;
  readonly episodeIndex: number;
  readonly label: string;
  readonly enabled: boolean;
}
export function registerCinemaRoutes(routes: readonly CinemaRouteDescriptor[]): CinemaRouteDescriptor[] {
  const seen = new Set<string>();
  return routes.filter(route => {
    if (!route.enabled || !route.sourceKey || !route.resourceId ||
        !Number.isInteger(route.episodeIndex) || route.episodeIndex < 0) return false;
    const key = JSON.stringify([route.sourceKey,route.resourceId,route.episodeIndex]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
