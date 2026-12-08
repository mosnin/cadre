"use client";

/**
 * <StreamingText>: an agent's message while it streams, with the reveal-03
 * character wave in the product's accent colour, and the normal message once
 * it is done.
 *
 *   <StreamingText text={message.text} done={message.status !== "streaming"}>
 *     {(final) => <Markdown>{final}</Markdown>}
 *   </StreamingText>
 *
 * `text` is the whole message so far (what AI SDKs and Convex/DB rows hold);
 * the component works out the delta itself. While streaming, the words are
 * appended imperatively into a span React renders empty, so React never
 * re-renders settled text and SplitText never re-splits it. When `done`
 * turns true the span is replaced by `children(final)` (or the plain text):
 * clean, unsplit text for copy, selection and screen readers, markdown
 * included. A message that is already done on mount (history) renders
 * straight away with no wave.
 *
 * Requires reveal-03.css and --reveal-03-wave mapped to the accent token.
 */

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createStreamReveal, preloadStreamReveal, type StreamReveal } from "./streaming";

export type StreamingTextProps = {
  /** The full text received so far. */
  text: string;
  /** The stream has ended. */
  done: boolean;
  /** How the finished message renders (markdown, links). Defaults to the plain text. */
  children?: (finalText: string) => ReactNode;
  className?: string;
};

export function StreamingText({ text, done, children, className }: StreamingTextProps) {
  const host = useRef<HTMLSpanElement>(null);
  const ctl = useRef<StreamReveal | null>(null);

  useEffect(() => {
    if (!done) preloadStreamReveal();
  }, [done]);

  // Feed deltas before paint so a chunk never flashes unhidden.
  useLayoutEffect(() => {
    if (done || !host.current) return;
    ctl.current ??= createStreamReveal(host.current);
    const c = ctl.current;
    if (text.startsWith(c.text)) c.push(text.slice(c.text.length));
    else {
      // The text was replaced (a regenerate, an edit): start over.
      c.reset();
      c.push(text);
    }
  }, [text, done]);

  useEffect(() => {
    if (done) ctl.current = null;
  }, [done]);

  if (done) {
    return <span className={className}>{children ? children(text) : text}</span>;
  }
  return (
    <span className={className} aria-busy="true">
      <span ref={host} className="r03-stream" />
    </span>
  );
}
