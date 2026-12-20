import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { clampView, FITTED, zoomAt, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP, type ZoomView } from "@/lib/image-zoom";

const BUTTON = "flex h-8 min-w-8 items-center justify-center rounded-full px-2 text-white/80 hover:bg-white/10 hover:text-white disabled:opacity-35";
const DOUBLE_CLICK_SCALE = 2.5;

/** The wheel or a pinch zooms, dragging moves, a double click switches between fitted and close up; + - 0 do the same
 * from the keyboard. `children` is the picture itself. */
export function ZoomableImage({ ready, className, children }: { ready: boolean; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ZoomView>(FITTED);
  const [dragging, setDragging] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());

  const sizes = useCallback(() => {
    const picture = content.current?.querySelector("img");
    const frame = box.current;
    if (!picture || !frame) return null;
    return { picture: { width: picture.offsetWidth, height: picture.offsetHeight }, box: { width: frame.clientWidth, height: frame.clientHeight }, frame: frame.getBoundingClientRect() };
  }, []);

  /** Zooms by `factor` around a point on the screen, or around the middle. */
  const zoom = useCallback((factor: number | ((scale: number) => number), point?: { x: number; y: number }) => {
    const size = sizes();
    if (!size) return;
    const at = point
      ? { x: point.x - size.frame.left - size.frame.width / 2, y: point.y - size.frame.top - size.frame.height / 2 }
      : { x: 0, y: 0 };
    setView((current) => zoomAt(current, typeof factor === "number" ? current.scale * factor : factor(current.scale), at, size.picture, size.box));
  }, [sizes]);

  useEffect(() => {
    const frame = box.current;
    if (!frame) return;
    // React's wheel handler is passive, so it cannot stop the page behind from scrolling.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      zoom(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)), { x: event.clientX, y: event.clientY });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "+" || event.key === "=") zoom(ZOOM_STEP);
      else if (event.key === "-") zoom(1 / ZOOM_STEP);
      else if (event.key === "0") setView(FITTED);
      else return;
      event.preventDefault();
    };
    frame.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    return () => {
      frame.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
    };
  }, [zoom]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as Element).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const now = { x: event.clientX, y: event.clientY };
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    pointers.current.set(event.pointerId, now);
    if (other) {
      const spread = Math.hypot(before.x - other.x, before.y - other.y);
      if (spread > 0) zoom(Math.hypot(now.x - other.x, now.y - other.y) / spread, { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 });
      return;
    }
    const size = sizes();
    if (size) setView((current) => clampView({ ...current, x: current.x + now.x - before.x, y: current.y + now.y - before.y }, size.picture, size.box));
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size === 0) setDragging(false);
  };

  const zoomed = view.scale > ZOOM_MIN;
  return (
    <div
      ref={box}
      data-zoomable-image=""
      className={cn("flex touch-none select-none items-center justify-center overflow-hidden", zoomed ? (dragging ? "cursor-grabbing" : "cursor-grab") : "cursor-zoom-in", className)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onDoubleClick={(event) => !(event.target as Element).closest("button") && zoom((scale) => (scale > ZOOM_MIN ? ZOOM_MIN : DOUBLE_CLICK_SCALE), { x: event.clientX, y: event.clientY })}
      onDragStart={(event) => event.preventDefault()}
    >
      <div
        ref={content}
        className={cn("flex size-full items-center justify-center", !dragging && "transition-transform duration-100 motion-reduce:transition-none")}
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
      >
        {children}
      </div>
      {ready && (
        <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 cursor-default items-center gap-0.5 rounded-full bg-black/65 p-1 text-[12px] backdrop-blur-sm">
          <button type="button" className={BUTTON} onClick={() => zoom(1 / ZOOM_STEP)} disabled={!zoomed} aria-label={t("browser.zoom.out")} title={t("browser.zoom.out")}><Minus size={15} /></button>
          <button type="button" className={cn(BUTTON, "w-14 tabular-nums")} onClick={() => setView(FITTED)} aria-label={t("browser.zoom.reset")} title={t("browser.zoom.reset")}>{Math.round(view.scale * 100)}%</button>
          <button type="button" className={BUTTON} onClick={() => zoom(ZOOM_STEP)} disabled={view.scale >= ZOOM_MAX} aria-label={t("browser.zoom.in")} title={t("browser.zoom.in")}><Plus size={15} /></button>
        </div>
      )}
    </div>
  );
}
