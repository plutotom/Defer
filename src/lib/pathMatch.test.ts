import { describe, expect, it } from 'vitest';
import { buildRegexFilter } from './utils';
import { findPathBlockMatch, urlMatchesPathBlock } from './pathMatch';
import type { BlockedSite } from '../types';

describe('urlMatchesPathBlock', () => {
  it('matches homepage only', () => {
    expect(urlMatchesPathBlock('https://www.youtube.com/', 'youtube.com', '/')).toBe(true);
    expect(urlMatchesPathBlock('https://youtube.com', 'youtube.com', '/')).toBe(true);
    expect(urlMatchesPathBlock('https://www.youtube.com/watch?v=1', 'youtube.com', '/')).toBe(
      false,
    );
  });

  it('matches path prefixes', () => {
    expect(
      urlMatchesPathBlock('https://www.youtube.com/feed/subscriptions', 'youtube.com', '/feed/subscriptions'),
    ).toBe(true);
    expect(
      urlMatchesPathBlock('https://m.youtube.com/feed/subscriptions', 'youtube.com', '/feed/subscriptions'),
    ).toBe(true);
    expect(urlMatchesPathBlock('https://youtube.com/feed', 'youtube.com', '/feed/subscriptions')).toBe(
      false,
    );
  });

  it('stays aligned with declarativeNetRequest regex filters', () => {
    const cases: Array<{ url: string; domain: string; path: string; matches: boolean }> = [
      { url: 'https://www.youtube.com/', domain: 'youtube.com', path: '/', matches: true },
      { url: 'https://youtube.com/watch', domain: 'youtube.com', path: '/', matches: false },
      {
        url: 'https://reddit.com/r/popular/hot',
        domain: 'reddit.com',
        path: '/r/popular',
        matches: true,
      },
    ];

    for (const { url, domain, path, matches } of cases) {
      const regex = new RegExp(buildRegexFilter(domain, path));
      expect(urlMatchesPathBlock(url, domain, path)).toBe(matches);
      expect(regex.test(url)).toBe(matches);
    }
  });
});

describe('findPathBlockMatch', () => {
  it('returns the first matching path rule', () => {
    const blocklist: BlockedSite[] = [
      {
        id: '1',
        url: 'youtube.com/feed/subscriptions',
        path: '/feed/subscriptions',
        regexFilter: buildRegexFilter('youtube.com', '/feed/subscriptions'),
        addedAt: 1,
      },
    ];

    expect(
      findPathBlockMatch('https://www.youtube.com/feed/subscriptions', blocklist)?.url,
    ).toBe('youtube.com/feed/subscriptions');
    expect(findPathBlockMatch('https://www.youtube.com/feed', blocklist)).toBeNull();
  });
});
