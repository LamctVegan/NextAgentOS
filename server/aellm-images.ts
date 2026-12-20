// aellm makes images as jobs (submit, poll, download); this answers like one synchronous Images API call.
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

export const AELLM_API = "https://api.aellm.store";
const POLL_MS = 3000;

const id = z.string().regex(/^[\w-]+$/);
const submittedSchema = z.object({ id });
const jobSchema = z.object({ images: z.array(z.object({ id, state: z.string() })).min(1) });

const refused = (status: number) => new Response(null, { status });

export async function aellmImageFetch(
  fetchImpl: typeof fetch,
  /** A FormData body edits or follows its pictures; a JSON one makes an image from text. */
  init: { headers: Record<string, string>; body: string | FormData; signal: AbortSignal },
  pollMs = POLL_MS,
): Promise<Response> {
  const { headers, signal } = init;
  const request = (path: string, body?: string | FormData) =>
    fetchImpl(`${AELLM_API}${path}`, { method: body ? "POST" : "GET", headers, body, redirect: "error", signal });

  const submitted = await request(typeof init.body === "string" ? "/v1/images" : "/v1/edits", init.body);
  // Only the submit's status is passed on: 401/402/403/429 tell the caller that nothing was started.
  if (!submitted.ok) return refused(submitted.status);
  const job = submittedSchema.parse(await submitted.json());
  for (;;) {
    const polled = await request(`/v1/jobs/${job.id}`);
    if (!polled.ok) return refused(502);
    const image = jobSchema.parse(await polled.json()).images[0]!;
    if (image.state === "failed") return refused(502);
    if (image.state === "done") {
      const file = await request(`/v1/files/${image.id}.png`);
      if (!file.ok) return refused(502);
      const b64 = Buffer.from(await file.arrayBuffer()).toString("base64");
      return Response.json({ data: [{ b64_json: b64 }] });
    }
    await sleep(pollMs, undefined, { signal });
  }
}
