import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeTargetBaseUrl } from '../../shared/targetUrl.ts';

test('API targets require an HTTP(S) base URL and preserve path prefixes', () => {
  assert.equal(normalizeTargetBaseUrl(' https://example.com/api/ '), 'https://example.com/api');
  assert.equal(normalizeTargetBaseUrl('http://localhost:3001'), 'http://localhost:3001');
  for (const value of ['ST04-V1', '/api', 'ftp://example.com', 'https://user:pass@example.com',
    'https://example.com?key=value', 'https://example.com/#fragment']) {
    assert.throws(() => normalizeTargetBaseUrl(value), value);
  }
});
