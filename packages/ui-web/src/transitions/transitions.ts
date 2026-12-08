/**
 * Admetos motion kit: transition controllers, the ones Cadre places.
 *
 * Framework-free orchestration for ./transitions.css, ported from the
 * Transitions.dev snippets (https://transitions.dev, free tier, by Jakub
 * Antalik) through the Admetos motion kit: every controller reads its timing
 * from the CSS variables, honours prefers-reduced-motion, never holds input
 * hostage, and returns `destroy()` so React effects can clean up.
 *
 * Copied: the shared helpers, streaming-text and magnetic-slider. Icon swap
 * is pure CSS driven by data-state (see ../icon-swap.tsx).
 */

/* ------------------------------------------------------------------ */
/* shared                                                              */
/* ------------------------------------------------------------------ */

export type Controller = { destroy(): void };

/** True when the person asked the OS for less motion. Read at call time. */
export function reducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

const timeCache = new Map<string, number>();

/**
 * A CSS time variable in ms: "250ms", "0.25s", or an expression such as
 * calc(var(--ui-motion-scale) * 250ms). A custom property's computed value
 * keeps calc() unevaluated, so an expression is resolved once by letting the
 * browser compute it as a transition-duration.
 */
export function readMs(name: string, fallback: number, el: Element = document.documentElement): number {
  const raw = getComputedStyle(el).getPropertyValue(name).trim();
  if (!raw) return fallback;
  const plain = raw.match(/^(-?[\d.]+)(ms|s)$/);
  if (plain) return parseFloat(plain[1] ?? "") * (plain[2] === "s" ? 1000 : 1);
  let ms = timeCache.get(raw);
  if (ms === undefined) {
    const probe = document.createElement("i");
    probe.style.transitionDuration = raw;
    if (!probe.style.transitionDuration) return fallback; // not a time at all
    probe.style.display = "none";
    document.documentElement.appendChild(probe);
    ms = parseFloat(getComputedStyle(probe).transitionDuration) * 1000; // always seconds
    probe.remove();
    if (!Number.isFinite(ms)) return fallback;
    timeCache.set(raw, ms);
  }
  return ms;
}

/** A unitless or px CSS variable as a number. */
export function readNum(name: string, fallback: number, el: Element = document.documentElement): number {
  const v = parseFloat(getComputedStyle(el).getPropertyValue(name));
  return Number.isFinite(v) ? v : fallback;
}

/** A CSS cubic-bezier() variable as motion/react's four numbers (Cadre). */
export function readBezier(
  name: string,
  fallback: [number, number, number, number],
  el: Element = document.documentElement,
): [number, number, number, number] {
  const raw = getComputedStyle(el).getPropertyValue(name).trim();
  const m = raw.match(/^cubic-bezier\(([^)]+)\)$/);
  const n = m?.[1]?.split(",").map((v) => Number.parseFloat(v)) ?? [];
  return n.length === 4 && n.every(Number.isFinite) ? (n as [number, number, number, number]) : fallback;
}

/* ------------------------------------------------------------------ */
/* streaming-text                                                      */
/* ------------------------------------------------------------------ */

/**
 * Words resolve one by one, --stream-gap apart, as text arrives.
 * `push(delta)` appends; a partial last word waits for the next delta or
 * `finish()`. Built for live captions and dictation, not agent replies
 * (those use reveal-03, see TRANSITIONS.md).
 */
export function streamWords(block: HTMLElement): Controller & { push(delta: string): void; finish(): void } {
  let pending = "";
  const queue: HTMLElement[] = [];
  let timer = 0;
  const drain = () => {
    if (timer) return;
    const step = () => {
      const w = queue.shift();
      if (!w) {
        timer = 0;
        return;
      }
      // A word revealed in the task that inserted it has no "before" style
      // and would pop in without its fade: flush its hidden state first.
      void w.offsetWidth;
      w.classList.add("is-in");
      timer = window.setTimeout(step, readMs("--stream-gap", 60));
    };
    step();
  };
  const emit = (text: string) => {
    for (const part of text.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        block.appendChild(document.createTextNode(part));
        continue;
      }
      const s = document.createElement("span");
      s.className = "t-stream-w";
      s.textContent = part;
      block.appendChild(s);
      if (reducedMotion()) s.classList.add("is-in");
      else queue.push(s);
    }
    drain();
  };
  return {
    push(delta) {
      pending += delta;
      const cut = pending.search(/\S*$/); // keep the unfinished word
      emit(pending.slice(0, cut));
      pending = pending.slice(cut);
    },
    finish() {
      emit(pending);
      pending = "";
    },
    destroy() {
      clearTimeout(timer);
      queue.forEach((w) => w.classList.add("is-in"));
    },
  };
}

/* ------------------------------------------------------------------ */
/* magnetic-slider                                                     */
/* ------------------------------------------------------------------ */

/**
 * A `.t-mslider` (role="slider", tabindex="0") over named stops. Held, the
 * thumb is the pointer; released, one spring carries thumb and fill to the
 * nearest stop. Arrows, Home, End and PageUp/PageDown work too.
 */
export function magneticSlider(
  el: HTMLElement,
  opts: { stops: string[]; index?: number; onChange?: (index: number) => void },
): Controller & { set(index: number): void } {
  const { stops } = opts;
  const last = stops.length - 1;
  let index = Math.max(0, Math.min(last, opts.index ?? 0));
  let held: number | null = null;
  let snapTimer = 0;
  const px = (n: string) => parseFloat(getComputedStyle(el).getPropertyValue(n)) || 0;
  const travel = () => el.getBoundingClientRect().width - px("--mslider-thumb") - px("--mslider-inset") * 2;

  // Stop marks on both layers, placed in CSS so they follow any width.
  el.querySelectorAll<HTMLElement>(".t-mslider-dots").forEach((layer) => {
    layer.replaceChildren(
      ...stops.map((_, i) => {
        const d = document.createElement("span");
        d.className = "t-mslider-dot";
        d.style.left = `calc(var(--mslider-inset) + (100% - var(--mslider-inset) * 2 - var(--mslider-thumb)) * ${last ? i / last : 0} + var(--mslider-thumb) / 2)`;
        return d;
      }),
    );
  });

  const paint = (ratio: number) => {
    const w = el.getBoundingClientRect().width;
    const x = travel() * ratio;
    const centre = px("--mslider-inset") + x + px("--mslider-thumb") / 2;
    el.style.setProperty("--x", x.toFixed(2) + "px");
    el.style.setProperty("--cut", (100 - (centre / w) * 100).toFixed(2) + "%");
    el.classList.toggle("is-min", ratio <= 0.0005);
  };
  const snap = () => {
    el.classList.add("is-snapping");
    clearTimeout(snapTimer);
    snapTimer = window.setTimeout(() => el.classList.remove("is-snapping"), readMs("--mslider-snap", 380) + 40);
  };
  const commit = (i: number, animate: boolean) => {
    const next = Math.max(0, Math.min(last, i));
    if (animate) snap();
    paint(last ? next / last : 0);
    el.setAttribute("aria-valuemin", "1");
    el.setAttribute("aria-valuemax", String(stops.length));
    el.setAttribute("aria-valuenow", String(next + 1));
    el.setAttribute("aria-valuetext", stops[next] ?? "");
    if (next !== index) {
      index = next;
      opts.onChange?.(index);
    }
  };
  const ratioFrom = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    const x = e.clientX - r.left - px("--mslider-inset") - px("--mslider-thumb") / 2;
    return Math.max(0, Math.min(1, x / travel()));
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    held = e.pointerId;
    try { el.setPointerCapture(e.pointerId); } catch { /* fine without */ }
    el.classList.remove("is-snapping");
    el.classList.add("is-grabbed");
    paint(ratioFrom(e));
  };
  const move = (e: PointerEvent) => {
    if (held === e.pointerId) paint(ratioFrom(e));
  };
  const up = (e: PointerEvent) => {
    if (held !== e.pointerId) return;
    held = null;
    el.classList.remove("is-grabbed");
    commit(Math.round(ratioFrom(e) * last), true);
  };
  const key = (e: KeyboardEvent) => {
    const to =
      e.key === "ArrowRight" || e.key === "ArrowUp" ? index + 1
      : e.key === "ArrowLeft" || e.key === "ArrowDown" ? index - 1
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : e.key === "PageUp" ? index + 2
      : e.key === "PageDown" ? index - 2
      : null;
    if (to == null) return;
    e.preventDefault();
    commit(to, true);
  };
  el.addEventListener("pointerdown", down);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  el.addEventListener("keydown", key);
  const ro = new ResizeObserver(() => paint(last ? index / last : 0));
  ro.observe(el);
  commit(index, false);
  return {
    set: (i) => commit(i, true),
    destroy() {
      ro.disconnect();
      clearTimeout(snapTimer);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("keydown", key);
    },
  };
}
