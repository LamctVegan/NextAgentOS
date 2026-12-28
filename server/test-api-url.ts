/** A test server on this computer may stand in for a keyed service; the key is never sent to any other address. */
export function testApiUrl(override: string | undefined, real: string): string {
  return override && /^http:\/\/127\.0\.0\.1:\d+$/.test(override) ? override : real;
}
