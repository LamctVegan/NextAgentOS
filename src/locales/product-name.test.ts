import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { locales } from "./index";

// Lower case is left alone: `openmausbot` is the command a person types.
const OLD_NAME = /Maus[Bb]ot/;
const file = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// Keys, identifiers, licence notices and upstream addresses keep the old name; what a person reads does not.
describe("the product's old name", () => {
  it("is in no translated text", () => {
    const found = Object.entries(locales).flatMap(([code, pack]) =>
      Object.entries(pack).filter(([, value]) => OLD_NAME.test(value!)).map(([key]) => `${code}: ${key}`));
    expect(found).toEqual([]);
  });

  it("is in no page title or system permission prompt", () => {
    expect(file("rail.html")).not.toMatch(/<title>[^<]*Maus[Bb]ot/);
    const shown = [...file("electron/resources/speech-helper-Info.plist").matchAll(/<key>(?:CFBundleDisplayName|NS\w+UsageDescription)<\/key>\s*<string>([^<]*)/g)];
    expect(shown).toHaveLength(3);
    expect(shown.filter(([, text]) => OLD_NAME.test(text!))).toEqual([]);
  });
});
