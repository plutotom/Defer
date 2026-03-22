export function normalizeUrl(input: string): string | null {
  let url = input.trim().toLowerCase();
  url = url.replace(/^https?:\/\//, '');
  url = url.replace(/^www\./, '');
  url = url.split('/')[0];
  const domainRegex = /^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/;
  if (!domainRegex.test(url)) return null;
  return url;
}

export function buildUrlFilter(domain: string): string {
  return `||${domain}`;
}
