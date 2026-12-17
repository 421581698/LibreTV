import type { SourceConfig } from '@/lib/types';

const MAX_SOURCES = 30;
const MAX_URL_LENGTH = 2048;
const MAX_NAME_LENGTH = 100;

/**
 * 只负责验证来源配置的数据结构和 URL 格式。
 *
 * 真正的 SSRF、DNS 和重定向安全检查，
 * 由 searchSources -> fetchUpstream -> ssrf 安全层负责。
 *
 * Lives outside the route module on purpose: a Next.js route file may only export
 * the HTTP handlers and route-segment config. Exporting a helper from a route
 * module under app/api makes the generated ".next/types" validator fail with
 * TS2344 once the route types exist.
 */
export function validateSources(
  rawSources: unknown,
): SourceConfig[] {
  if (rawSources === undefined) {
    return [];
  }

  if (!Array.isArray(rawSources)) {
    throw new Error('INVALID_SOURCES');
  }

  if (rawSources.length > MAX_SOURCES) {
    throw new Error('TOO_MANY_SOURCES');
  }

  const sources: SourceConfig[] = [];
  const seenKeys = new Set<string>();

  for (const raw of rawSources) {
    if (
      !raw ||
      typeof raw !== 'object' ||
      Array.isArray(raw)
    ) {
      throw new Error('INVALID_SOURCE');
    }

    const item = raw as Record<string, unknown>;

    if (
      typeof item.key !== 'string' ||
      typeof item.name !== 'string' ||
      typeof item.url !== 'string'
    ) {
      throw new Error('INVALID_SOURCE_FIELDS');
    }

    const key = item.key.trim();
    const name = item.name.trim();
    const url = item.url.trim();

    if (
      !key ||
      key.length > MAX_NAME_LENGTH ||
      !name ||
      name.length > MAX_NAME_LENGTH ||
      !url ||
      url.length > MAX_URL_LENGTH
    ) {
      throw new Error('INVALID_SOURCE_FIELDS');
    }

    let parsed: URL;

    try {
      parsed = new URL(url);
    } catch {
      throw new Error('INVALID_SOURCE_URL');
    }

    if (
      parsed.protocol !== 'http:' &&
      parsed.protocol !== 'https:'
    ) {
      throw new Error('INVALID_SOURCE_PROTOCOL');
    }

    if (
      parsed.username ||
      parsed.password ||
      !parsed.hostname
    ) {
      throw new Error('INVALID_SOURCE_URL');
    }

    if (seenKeys.has(key)) {
      continue;
    }

    seenKeys.add(key);

    const source: SourceConfig = {
      key,
      name,
      url: parsed.toString(),
      isAdult: item.isAdult === true,
    };

    if (typeof item.detail === 'string') {
      source.detail = item.detail.slice(0, 2048);
    }

    // Preserve trusted CMS metadata supplied by the built-in source registry.
    // Metadata URLs are constrained to the same HTTPS origin as the validated API URL.
    for (const field of ['api', 'from'] as const) {
      if (typeof item[field] !== 'string' || item[field].length > 2048) continue;
      try {
        const metadataUrl = new URL(item[field] as string);
        if (metadataUrl.protocol === 'https:' && metadataUrl.origin === parsed.origin) {
          source[field] = metadataUrl.toString();
        }
      } catch {
        // Ignore malformed optional metadata; the validated API URL remains usable.
      }
    }
    if (typeof item.type === 'number' && Number.isInteger(item.type) && item.type >= 1 && item.type <= 10) {
      source.type = item.type;
    }
    if (typeof item.weight === 'number' && Number.isFinite(item.weight) && item.weight >= 0 && item.weight <= 1000) {
      source.weight = item.weight;
    }

    sources.push(source);
  }

  // Lower configured weight is the default tie-breaker; stable ordering is retained
  // for sources without an explicit weight.
  return sources.sort((a, b) =>
    (a.weight ?? Number.POSITIVE_INFINITY) - (b.weight ?? Number.POSITIVE_INFINITY)
  );
}

