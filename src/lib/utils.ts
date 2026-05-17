import type { BlockedSite } from '../types';

const DOMAIN_REGEX =
  /^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/;

export interface ParsedBlockTarget {
  domain: string;
  path?: string;
  displayUrl: string;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** @deprecated Use parseBlockInput — kept for callers that only need a hostname. */
export function normalizeUrl(input: string): string | null {
  const parsed = parseBlockInput(input);
  if (!parsed || parsed.path) return null;
  return parsed.domain;
}

/**
 * Parse a domain or domain+path entry (e.g. "youtube.com/", "reddit.com/r/popular").
 * Returns null when the hostname is invalid.
 */
export function parseBlockInput(input: string): ParsedBlockTarget | null {
  let rest = input.trim().toLowerCase();
  if (!rest) return null;

  rest = rest.replace(/^https?:\/\//, '');
  rest = rest.replace(/^www\./, '');

  const slashIndex = rest.indexOf('/');
  let hostPart: string;
  let pathPart: string | undefined;

  if (slashIndex === -1) {
    hostPart = rest.split(/[?#]/)[0];
    pathPart = undefined;
  } else {
    hostPart = rest.slice(0, slashIndex);
    const rawPath = rest.slice(slashIndex).split(/[?#]/)[0];
    pathPart = rawPath || '/';
  }

  if (!DOMAIN_REGEX.test(hostPart)) return null;

  if (pathPart !== undefined && !pathPart.startsWith('/')) {
    pathPart = `/${pathPart}`;
  }

  const displayUrl = pathPart ? `${hostPart}${pathPart}` : hostPart;
  return { domain: hostPart, path: pathPart, displayUrl };
}

export function blockTargetKey(domain: string, path?: string): string {
  return path ? `${domain}${path}` : domain;
}

export function buildUrlFilter(domain: string): string {
  return `||${domain}`;
}

/**
 * RE2 regex matched against the full navigation URL. Subdomains are included.
 * Path "/" matches only the site root; other paths use prefix matching.
 */
export function buildRegexFilter(domain: string, path: string): string {
  const hostPattern = `([^/]+\\.)*${escapeRegex(domain)}`;
  const suffix = '([?#].*)?$';

  if (path === '/') {
    return `^https?://${hostPattern}/?${suffix}`;
  }

  const pathPattern = escapeRegex(path);
  return `^https?://${hostPattern}${pathPattern}(/.*)?${suffix}`;
}

export function buildBlockedSiteFields(
  domain: string,
  path?: string,
): Pick<BlockedSite, 'url' | 'urlFilter' | 'regexFilter' | 'path'> {
  const displayUrl = path ? `${domain}${path}` : domain;
  if (path) {
    return {
      url: displayUrl,
      path,
      regexFilter: buildRegexFilter(domain, path),
    };
  }
  return {
    url: displayUrl,
    urlFilter: buildUrlFilter(domain),
  };
}

export function isBlockTargetDuplicate(
  blocklist: { url: string }[],
  displayUrl: string,
): boolean {
  return blocklist.some((s) => s.url === displayUrl);
}
