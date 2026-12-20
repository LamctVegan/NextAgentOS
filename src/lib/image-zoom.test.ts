import { describe, expect, it } from "vitest";

import { clampView, FITTED, ZOOM_MAX, zoomAt } from "./image-zoom";

const picture = { width: 400, height: 300 };
const box = { width: 600, height: 400 };

describe("image zoom", () => {
  it("keeps the spot under the pointer where it is", () => {
    const view = zoomAt(FITTED, 4, { x: 100, y: 50 }, picture, box);
    // The picture point under (100, 50) before is (100, 50); after, it sits at x + 100 * 4.
    expect([view.x + 100 * view.scale, view.y + 50 * view.scale]).toEqual([100, 50]);
  });

  it("stays within the zoom range and the picture's edges", () => {
    expect(zoomAt(FITTED, 100, { x: 0, y: 0 }, picture, box).scale).toBe(ZOOM_MAX);
    expect(clampView({ scale: 2, x: 9999, y: -9999 }, picture, box)).toEqual({ scale: 2, x: 100, y: -100 });
  });

  it("centres the picture again when zoomed back out", () => {
    expect(zoomAt({ scale: 3, x: 80, y: 40 }, 0.5, { x: 10, y: 10 }, picture, box)).toEqual(FITTED);
  });
});
