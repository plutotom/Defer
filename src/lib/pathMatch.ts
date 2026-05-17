import type { BlockedSite } from '../types';

/** True when hostname is the domain or a subdomain of it. */
export function hostnameMatchesDomain(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase();
  const d = domain.toLowerCase();
  return host === d || host.endsWith(`.${d}`);
}

/**
 * JS matcher for path-specific rules. Must stay aligned with buildRegexFilter().
 * Path "/" is homepage only; other paths use prefix matching.
 */
export function urlMatchesPathBlock(url: string, domain: string, path: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (!hostnameMatchesDomain(parsed.hostname, domain)) return false;

  const pathname = parsed.pathname || '/';

  if (path === '/') {
    return pathname === '/' || pathname === '';
  }

  return pathname === path || pathname.startsWith(`${path}/`);
}

export function getSiteDomain(site: BlockedSite): string {
  if (site.path) {
    return site.url.slice(0, site.url.length - site.path.length);
  }
  return site.url;
}

export function findPathBlockMatch(
  url: string,
  blocklist: BlockedSite[],
): BlockedSite | null {
  for (const site of blocklist) {
    if (!site.path) continue;
    const domain = getSiteDomain(site);
    if (urlMatchesPathBlock(url, domain, site.path)) return site;
  }
  return null;
}
