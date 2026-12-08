/**
 * Streaming adapter for the reveal-03 character wave: agent text that
 * arrives in pieces gets the wave as it arrives, and text that has already
 * settled is never split again.
 *
 * Each new run of whole words is wrapped in its own
 *   <span class="r03-chunk"><span data-reveal-03>words</span></span>
 * and revealed with textReveal03(chunk), so SplitText only ever touches that
 * chunk. A partial word waits for the next delta (or finish()) so a word is
 * never cut across two chunks, and the whitespace between chunks stays a
 * plain text node so words never run together.
 *
 * GSAP is loaded lazily: the first controller starts `import("./textReveal03")`;
 * chunks that arrive before it resolves are queued (hidden by the spec's
 * visibility rule) and revealed together when it lands.
 *
 * Reduced motion: no wave and no GSAP download, plain text appended as it arrives.
 */

type Reveal = (scope: Element, delay?: number) => void;

let revealModule: Promise<Reveal> | null = null;
function loadReveal(): Promise<Reveal> {
  revealModule ??= import("./textReveal03").then((m) => m.textReveal03 as Reveal);
  return revealModule;
}

/** Start the GSAP download early (e.g. when the agent starts thinking). Safe to call often. */
export function preloadStreamReveal(): void {
  if (!prefersReducedMotion()) void loadReveal().catch(() => {});
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export type StreamReveal = {
  /** Append newly arrived text (a delta, not the whole message). */
  push(delta: string): void;
  /** The stream ended: flush the last partial word. Returns the full text. */
  finish(): string;
  /** Remove everything this controller added. */
  reset(): void;
  /** The full text received so far. */
  readonly text: string;
};

export function createStreamReveal(container: HTMLElement): StreamReveal {
  const doc = container.ownerDocument;
  const reduced = prefersReducedMotion();
  let full = "";
  let pending = "";
  let reveal: Reveal | null = null;
  let alive = true;
  const queue: HTMLElement[] = [];

  const unhide = (chunk: HTMLElement) => {
    // GSAP failed to load: show the words plainly rather than keep them hidden.
    chunk.querySelector<HTMLElement>("[data-reveal-03]")?.style.setProperty("visibility", "visible");
  };

  if (!reduced) {
    loadReveal()
      .then((fn) => {
        reveal = fn;
        if (alive) queue.splice(0).forEach((chunk) => fn(chunk));
      })
      .catch(() => queue.splice(0).forEach(unhide));
  }

  const appendWords = (words: string) => {
    if (!words) return;
    if (reduced) {
      container.append(doc.createTextNode(words));
      return;
    }
    const chunk = doc.createElement("span");
    chunk.className = "r03-chunk";
    const inner = doc.createElement("span");
    inner.setAttribute("data-reveal-03", "");
    inner.textContent = words;
    chunk.append(inner);
    container.append(chunk);
    if (reveal) reveal(chunk);
    else queue.push(chunk);
  };

  const appendSpace = (space: string) => {
    if (space) container.append(doc.createTextNode(space));
  };

  /** Splits text into [whole words, the whitespace after them, the partial word left over]. */
  const cut = (text: string): [string, string, string] => {
    const m = /\s+(?=\S*$)/.exec(text);
    if (!m) return ["", "", text];
    return [text.slice(0, m.index), m[0], text.slice(m.index + m[0].length)];
  };

  return {
    push(delta) {
      if (!delta) return;
      full += delta;
      pending += delta;
      const [words, space, rest] = cut(pending);
      if (!words && !space) return;
      appendWords(words);
      appendSpace(space);
      pending = rest;
    },
    finish() {
      appendWords(pending);
      pending = "";
      return full;
    },
    reset() {
      alive = false;
      queue.length = 0;
      container.replaceChildren();
      full = "";
      pending = "";
      alive = true;
    },
    get text() {
      return full;
    },
  };
}
