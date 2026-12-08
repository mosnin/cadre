/**
 * textReveal03: the spec's GSAP SplitText character wave
 * (specs/reveal-03-char-wave.md, section 8), verbatim except for TypeScript
 * annotations and two marked KIT CHANGEs:
 *   1. CONFIG.waveColor reads the product's accent through --reveal-03-wave
 *      (the resolver resolves var() like any other colour), falling back to the spec's #F93600.
 *   2. parseColorChannels also accepts oklch()/lab()/color() computed colours
 *      by normalising them to rgb() through a 1x1 canvas, so products whose
 *      tokens are oklch get the wave instead of the green fallback or no reveal.
 * Everything else (resolver element, keyframe building, scrub logic, clamp()) is the spec.
 *
 * Importing this module loads GSAP. Streaming surfaces import it lazily
 * (see streaming.ts), never from a shared entry bundle.
 */
import gsap from "gsap";
import { SplitText } from "gsap/SplitText";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(SplitText, ScrollTrigger);

type Channels = { r: number; g: number; b: number; a: number };

let normaliser: CanvasRenderingContext2D | null | undefined;
/** Any CSS colour to "rgba(r, g, b, a)" in sRGB, or null. */
function toRgbString(colorValue: string): string | null {
  if (typeof document === "undefined") return null;
  if (normaliser === undefined) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    normaliser = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (!normaliser) return null;
  normaliser.clearRect(0, 0, 1, 1);
  normaliser.fillStyle = "#000";
  normaliser.fillStyle = colorValue;
  normaliser.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = normaliser.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${Math.round(((a ?? 255) / 255) * 1000) / 1000})`;
}


export function textReveal03(
  scope: Document | Element = document,
  delay = 0,
  { ignoreManual = false }: { ignoreManual?: boolean } = {},
): void {
  const CONFIG = {
    baseAlpha: 0.1,
    // KIT CHANGE 1: the wave is the product's accent token, with the spec's colour as the fallback.
    waveColor: "var(--reveal-03-wave, #F93600)",
    duration: 0.7,
    stagger: 0.03,
    ease: "linear",
    scrollStart: "top 85%",
    scrubStart: "top 80%",
    scrubEnd: "top 20%",
    once: true,
    markers: false,
  };

  const RGB_COLOR_RE = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/;
  const RESOLVER_ATTR = "data-text-reveal-03-color-resolver";
  const root: Document = (scope as Element).ownerDocument || document;

  function clamp01(value: number) {
    return Math.max(0, Math.min(1, value));
  }

  function parseColorChannels(colorValue: string): Channels | null {
    // KIT CHANGE 2: computed colours from oklch()/lab()/color() tokens are not rgb();
    // normalise them to rgb() first (see toRgbString below). rgb() input is unchanged.
    const match = colorValue.match(RGB_COLOR_RE) || toRgbString(colorValue)?.match(RGB_COLOR_RE);
    if (!match) return null;
    return {
      r: parseInt(match[1]!),
      g: parseInt(match[2]!),
      b: parseInt(match[3]!),
      a: match[4] === undefined ? 1 : parseFloat(match[4]),
    };
  }

  function formatColor({ r, g, b, a = 1 }: Channels) {
    const alpha = clamp01(a);
    const rounded = [Math.round(r), Math.round(g), Math.round(b)];
    return alpha < 1 ? `rgba(${rounded[0]}, ${rounded[1]}, ${rounded[2]}, ${alpha})` : `rgb(${rounded[0]}, ${rounded[1]}, ${rounded[2]})`;
  }

  function mixColorChannels(from: Channels, to: Channels, amount: number): Channels {
    return {
      r: from.r + (to.r - from.r) * amount,
      g: from.g + (to.g - from.g) * amount,
      b: from.b + (to.b - from.b) * amount,
      a: from.a + (to.a - from.a) * amount,
    };
  }

  function getColorResolverEl(): HTMLElement {
    let resolver = root.querySelector<HTMLElement>(`[${RESOLVER_ATTR}]`);
    if (!resolver) {
      resolver = root.createElement("span");
      resolver.setAttribute("aria-hidden", "true");
      resolver.setAttribute(RESOLVER_ATTR, "");
      resolver.style.position = "fixed";
      resolver.style.visibility = "hidden";
      resolver.style.pointerEvents = "none";
      resolver.style.top = "-9999px";
      resolver.style.left = "-9999px";
      resolver.style.whiteSpace = "pre";
      (root.body || root.documentElement).appendChild(resolver);
    }
    return resolver;
  }

  function resolveColorChannels(colorValue: string) {
    const resolver = getColorResolverEl();
    resolver.style.color = "";
    resolver.style.color = colorValue;
    if (!resolver.style.color) return null;
    return parseColorChannels(getComputedStyle(resolver).color);
  }

  const allSplitEls = scope.querySelectorAll<HTMLElement>("[data-reveal-03]");
  const autoEls = ignoreManual ? [...allSplitEls] : [...allSplitEls].filter((el) => !el.hasAttribute("data-manual"));

  gsap.set(autoEls, { visibility: "visible" });

  allSplitEls.forEach((el) => {
    if (!ignoreManual && el.hasAttribute("data-manual")) {
      SplitText.create(el, {
        type: "chars, words, lines",
        tag: "span",
        autoSplit: true,
        linesClass: "line",
        wordsClass: "word",
        charsClass: "char",
      });
      return;
    }

    const scrollMode = el.getAttribute("data-scroll");
    const useScroll = el.hasAttribute("data-scroll");
    const useScrub = scrollMode === "scrub";

    SplitText.create(el, {
      type: "chars, words, lines",
      tag: "span",
      autoSplit: true,
      linesClass: "line",
      wordsClass: "word",
      charsClass: "char",
      onSplit(instance) {
        const durationValue = parseFloat(el.dataset.duration!);
        const staggerValue = parseFloat(el.dataset.stagger!);
        const delayValue = parseFloat(el.dataset.delay!);
        const duration = Number.isNaN(durationValue) ? CONFIG.duration : durationValue;
        const stagger = Number.isNaN(staggerValue) ? CONFIG.stagger : staggerValue;
        const elDelay = Number.isNaN(delayValue) ? 0 : delayValue;
        const ease = el.dataset.ease || CONFIG.ease;

        const targets = instance.chars;
        const once = el.hasAttribute("data-once") ? el.getAttribute("data-once") !== "false" : CONFIG.once;

        const cc = getComputedStyle(el).color;
        const finalChannels = parseColorChannels(cc);
        if (!finalChannels) return;

        const { r, g, b, a: finalAlpha } = finalChannels;
        const baseAlpha = clamp01(finalAlpha * CONFIG.baseAlpha);
        const waveChannels = resolveColorChannels(CONFIG.waveColor) || { r: 151, g: 254, b: 0, a: 1 };
        const waveColor = formatColor(waveChannels);
        const baseColor = `rgba(${r}, ${g}, ${b}, ${baseAlpha})`;
        const finalColor = formatColor(finalChannels);
        const preWaveMix = resolveColorChannels(`color-mix(in oklch, rgb(${r}, ${g}, ${b}) 22%, ${waveColor})`)
          || mixColorChannels({ r, g, b, a: 1 }, waveChannels, 0.78);
        const preWaveColor = formatColor({ ...preWaveMix, a: baseAlpha });

        const buildColorKeyframes = () => {
          const baseToTintDuration = duration * 0.12;
          const tintToWaveDuration = duration * 0.18;
          return [
            { color: preWaveColor, duration: baseToTintDuration, ease },
            { color: waveColor, duration: tintToWaveDuration, ease },
            { color: finalColor, duration: duration - baseToTintDuration - tintToWaveDuration, ease },
          ];
        };

        if (useScrub) {
          const charTweens: (gsap.core.Tween | null)[] = targets.map(() => null);
          const scrubStep = Math.max(stagger, 0);
          const totalScrubTime = elDelay + duration + Math.max(0, targets.length - 1) * scrubStep;
          let activeCount = 0;

          const getActiveCount = (playhead: number) => {
            if (!targets.length) return 0;
            if (scrubStep === 0) return playhead > elDelay ? targets.length : 0;
            const revealTime = playhead - elDelay;
            if (revealTime <= 0) return 0;
            return Math.min(targets.length, Math.ceil(revealTime / scrubStep));
          };

          const syncScrubChars = (playhead: number) => {
            const nextActiveCount = getActiveCount(playhead);
            if (nextActiveCount > activeCount) {
              for (let i = activeCount; i < nextActiveCount; i += 1) {
                charTweens[i]?.kill();
                gsap.set(targets[i]!, { color: baseColor });
                charTweens[i] = gsap.to(targets[i]!, {
                  keyframes: buildColorKeyframes(),
                  overwrite: "auto",
                });
              }
            } else if (nextActiveCount < activeCount) {
              for (let i = nextActiveCount; i < activeCount; i += 1) {
                charTweens[i]?.kill();
                charTweens[i] = null;
                gsap.set(targets[i]!, { color: baseColor });
              }
            }
            activeCount = nextActiveCount;
          };

          gsap.set(targets, { color: baseColor });

          const scrubState = { playhead: 0 };
          const scrubTween = gsap.to(scrubState, {
            playhead: totalScrubTime,
            duration: 1,
            ease: "none",
            onUpdate: () => syncScrubChars(scrubState.playhead),
            scrollTrigger: {
              trigger: el,
              start: CONFIG.scrubStart,
              end: CONFIG.scrubEnd,
              scrub: true,
              markers: CONFIG.markers,
              ...(once && { onLeave: (self) => self.kill(false) }),
            },
          });

          syncScrubChars(scrubState.playhead);
          return scrubTween;
        }

        const tween: gsap.TweenVars = {
          keyframes: buildColorKeyframes(),
          stagger,
          delay: useScroll ? elDelay : elDelay + delay,
        };

        if (useScroll) {
          const start = scrollMode || CONFIG.scrollStart;
          tween.scrollTrigger = {
            trigger: el,
            start: `clamp(${start})`,
            markers: CONFIG.markers,
            ...(once ? { once: true } : { toggleActions: "play none none reverse" }),
          };
        }

        gsap.set(targets, { color: baseColor });
        return gsap.to(targets, tween);
      },
    });
  });
}
