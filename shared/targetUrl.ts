export function normalizeTargetBaseUrl(value: string): string {
  const input = value.trim();
  if (!/^https?:\/\//i.test(input)) {
    throw new Error('Enter an HTTP(S) API base URL without credentials, query parameters or fragments.');
  }
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Enter an HTTP(S) API base URL without credentials, query parameters or fragments.');
  }
  return url.href.replace(/\/+$/, '');
}
