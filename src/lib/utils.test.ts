import { describe, expect, it } from 'vitest';
import {
  parseBlockInput,
  buildBlockedSiteFields,
  buildRegexFilter,
  buildUrlFilter,
  isBlockTargetDuplicate,
} from './utils';

describe('parseBlockInput', () => {
  it('parses a bare domain', () => {
    expect(parseBlockInput('reddit.com')).toEqual({
      domain: 'reddit.com',
      path: undefined,
      displayUrl: 'reddit.com',
    });
  });

  it('parses domain with homepage path', () => {
    expect(parseBlockInput('youtube.com/')).toEqual({
      domain: 'youtube.com',
      path: '/',
      displayUrl: 'youtube.com/',
    });
  });

  it('parses domain with nested path', () => {
    expect(parseBlockInput('reddit.com/r/popular')).toEqual({
      domain: 'reddit.com',
      path: '/r/popular',
      displayUrl: 'reddit.com/r/popular',
    });
  });

  it('strips protocol, www, and query from full URLs', () => {
    expect(parseBlockInput('https://www.youtube.com/watch?v=abc')).toEqual({
      domain: 'youtube.com',
      path: '/watch',
      displayUrl: 'youtube.com/watch',
    });
  });

  it('rejects invalid hostnames', () => {
    expect(parseBlockInput('notaurl@@')).toBeNull();
  });
});

describe('buildBlockedSiteFields', () => {
  it('uses urlFilter for whole-domain blocks', () => {
    expect(buildBlockedSiteFields('reddit.com')).toEqual({
      url: 'reddit.com',
      urlFilter: '||reddit.com',
    });
  });

  it('uses regexFilter for path blocks', () => {
    const fields = buildBlockedSiteFields('youtube.com', '/');
    expect(fields.url).toBe('youtube.com/');
    expect(fields.path).toBe('/');
    expect(fields.regexFilter).toBe(buildRegexFilter('youtube.com', '/'));
    expect(fields.urlFilter).toBeUndefined();
  });
});

describe('buildRegexFilter', () => {
  it('matches homepage only', () => {
    const filter = buildRegexFilter('youtube.com', '/');
    expect('https://www.youtube.com/').toMatch(new RegExp(filter));
    expect('https://youtube.com').toMatch(new RegExp(filter));
    expect('https://www.youtube.com/watch?v=1').not.toMatch(new RegExp(filter));
  });

  it('matches path prefixes', () => {
    const filter = buildRegexFilter('reddit.com', '/r/popular');
    expect('https://reddit.com/r/popular').toMatch(new RegExp(filter));
    expect('https://old.reddit.com/r/popular/hot').toMatch(new RegExp(filter));
    expect('https://reddit.com/r/all').not.toMatch(new RegExp(filter));
  });
});

describe('isBlockTargetDuplicate', () => {
  it('treats domain and path entries as distinct', () => {
    const blocklist = [{ url: 'youtube.com' }];
    expect(isBlockTargetDuplicate(blocklist, 'youtube.com/')).toBe(false);
    expect(isBlockTargetDuplicate(blocklist, 'youtube.com')).toBe(true);
  });
});

describe('buildUrlFilter', () => {
  it('anchors on domain', () => {
    expect(buildUrlFilter('reddit.com')).toBe('||reddit.com');
  });
});
