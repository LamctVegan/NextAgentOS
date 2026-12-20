import { readFile, stat } from "node:fs/promises";
import { extname } from "node:path";

import type { ImageInput } from "./image-generation.ts";
import { botFileSource, PageBundleError, type BotFolders } from "./pages/bundle.ts";
import { extractTurnImages } from "./turn-images.ts";

export const REFERENCE_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const REFERENCE_HELP =
  "a path in your working folder, attached:N (the Nth image of the person's latest message that has images) or made:N (the Nth image you made most recently)";

const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

const CHAT_REFERENCE = /^(attached|made):(\d{1,2})$/;
export const isChatReference = (reference: string) => CHAT_REFERENCE.test(reference);

export interface ReferenceSources {
  folders: BotFolders;
  /** This conversation's messages, oldest first. */
  messages: () => readonly { role: string; text?: string; attachments?: readonly { kind: string; path: string }[] }[];
  /** Images this turn has made and not yet attached. */
  parked: () => readonly { kind: string; path: string }[];
  attachmentsDir?: string;
}

async function chatImages(from: "attached" | "made", sources: ReferenceSources): Promise<string[]> {
  if (from === "made") {
    const parked = sources.parked().filter((file) => file.kind === "image").map((file) => file.path);
    if (parked.length) return parked;
  }
  for (const message of [...sources.messages()].reverse()) {
    const paths = from === "made"
      ? (message.role === "bot" ? message.attachments ?? [] : []).filter((file) => file.kind === "image").map((file) => file.path)
      : message.role === "user" && message.text
        ? extractTurnImages(message.text, { attachmentsDir: sources.attachmentsDir, maxCount: Infinity, maxBytes: Infinity }).images.map((image) => image.path)
        : [];
    if (paths.length) return paths;
  }
  return [];
}

/** The image a reference names, or a sentence saying what is wrong with it. */
export async function readReferenceImage(reference: string, sources: ReferenceSources): Promise<ImageInput | string> {
  const shown = reference.slice(0, 200);
  const chat = CHAT_REFERENCE.exec(reference);
  let target: string | undefined;
  if (chat) {
    target = (await chatImages(chat[1] as "attached" | "made", sources))[Number(chat[2]) - 1];
    if (!target) return `There is no image ${shown} in this conversation.`;
  } else {
    try {
      target = await botFileSource(reference, sources.folders);
    } catch (error) {
      if (!(error instanceof PageBundleError)) throw error;
      return error.status === 403 ? "Only files in your working folder can be read. Save it there first." : `Nothing was found at ${shown}.`;
    }
  }
  const mime = IMAGE_TYPES[extname(target).toLowerCase()];
  if (!mime) return `${shown} is not a PNG, JPEG or WebP image.`;
  const info = await stat(target);
  if (!info.isFile()) return "An image must be a file, not a folder.";
  if (info.size > REFERENCE_IMAGE_MAX_BYTES) return `${shown} is over ${REFERENCE_IMAGE_MAX_BYTES / 1024 / 1024} MB. Make it smaller first.`;
  return { bytes: await readFile(target), mime };
}

export async function readReferenceImages(references: readonly string[], sources: ReferenceSources): Promise<ImageInput[] | string> {
  const images: ImageInput[] = [];
  for (const reference of references) {
    const image = await readReferenceImage(reference, sources);
    if (typeof image === "string") return image;
    images.push(image);
  }
  return images;
}
