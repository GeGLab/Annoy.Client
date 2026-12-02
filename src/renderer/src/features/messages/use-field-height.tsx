import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { t as translate } from "../../../../shared/localization/index.ts";

/** By itself the field grows up to 12 whole lines, fewer in a low window; past that, the person pulls the edge. */
const LINES = 12;
const MIN_LINES = 4;
const STEP = 40;
function automatic(el: HTMLElement, windowHeight: number): number {
  const style = getComputedStyle(el), line = Number.parseFloat(style.lineHeight) || 20;
  const lines = Math.min(LINES, Math.max(MIN_LINES, Math.floor((windowHeight * 0.35) / line)));
  return Math.ceil(lines * line + Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom) + el.offsetHeight - el.clientHeight);
}

export function useFieldHeight(input: RefObject<HTMLTextAreaElement | null>, text: string) {
  const [pulled, setPulled] = useState<number | null>(null);
  const [content, setContent] = useState(0);
  const [auto, setAuto] = useState(0);
  const [windowHeight, setWindowHeight] = useState(innerHeight);
  const drag = useRef<{ y: number; height: number } | null>(null);
  // The whole text, as long as part of the conversation stays in sight.
  const max = Math.max(auto, Math.min(content, Math.round(windowHeight * 0.7)));
  useEffect(() => {
    const resized = () => setWindowHeight(innerHeight);
    window.addEventListener("resize", resized);
    return () => window.removeEventListener("resize", resized);
  }, []);
  useEffect(() => { if (!text) setPulled(null); }, [text]);
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    const scroll = el.scrollTop;
    el.style.maxHeight = "none";
    el.style.height = "auto";
    const border = el.offsetHeight - el.clientHeight, needed = el.scrollHeight + border;
    const own = automatic(el, windowHeight);
    el.style.height = `${Math.min(needed, Math.max(own, Math.min(pulled ?? 0, Math.round(windowHeight * 0.7))))}px`;
    el.scrollTop = scroll;
    setContent(needed);
    setAuto(own);
  }, [text, pulled, windowHeight]);
  const height = Math.min(Math.max(pulled ?? auto, auto), max);
  const pull = (value: number) => setPulled(Math.round(Math.min(max, Math.max(auto, value))));
  return content > auto && (
    <div
      className="field-edge"
      role="separator"
      aria-orientation="horizontal"
      aria-label={translate("messages.fieldHeight")}
      title={translate("messages.fieldHeight")}
      aria-valuemin={auto}
      aria-valuemax={max}
      aria-valuenow={height}
      tabIndex={0}
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { y: event.clientY, height };
      }}
      onPointerMove={(event) => { if (drag.current) pull(drag.current.height + drag.current.y - event.clientY); }}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onDoubleClick={() => pull(height < max ? max : auto)}
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        pull(height + (event.key === "ArrowUp" ? STEP : -STEP));
      }}
    />
  );
}
