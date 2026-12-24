const MAX_REDIRECTS = 3;

/** Security invariant: a link a job returns is fetched only over HTTPS to a named host, at every redirect, and never
 * with the API key. */
function publicUrl(vendor: string, value: string, base?: URL): URL {
  const url = new URL(value, base);
  const host = url.hostname.toLowerCase();
  const literalAddress = host.startsWith("[") || /^[\d.]+$/.test(host);
  if (url.protocol !== "https:" || literalAddress || !host.includes(".") || host.endsWith(".local") || host.endsWith(".localhost")) {
    throw new Error(`${vendor} returned a download link that is not a public HTTPS address`);
  }
  return url;
}

export async function downloadJobFile(vendor: string, fetchImpl: typeof fetch, link: string, signal: AbortSignal): Promise<Response> {
  let url = publicUrl(vendor, link);
  for (let hop = 0; ; hop += 1) {
    const response = await fetchImpl(url.href, { redirect: "manual", signal });
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location || hop >= MAX_REDIRECTS) return response;
    await response.body?.cancel().catch(() => undefined);
    url = publicUrl(vendor, location, url);
  }
}

export async function boundedBytes(vendor: string, response: Response, maxBytes: number): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let received = 0;
  for await (const chunk of response.body ?? []) {
    received += chunk.byteLength;
    if (received > maxBytes) throw new Error(`The ${vendor} file is larger than this app keeps`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
