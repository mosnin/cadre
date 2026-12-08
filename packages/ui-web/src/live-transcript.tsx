import { useEffect, useRef } from "react";
import { type Controller, streamWords } from "./transitions/transitions";
import "./transitions/transitions.css";

type Stream = Controller & { push(delta: string): void; finish(): void };

/**
 * A person's words as they are heard (Transitions.dev streaming text): each
 * new word resolves in place. Speech recognition revises its guess, so a
 * change that is not an extension keeps the words both versions share and
 * streams only what differs. Never for an agent's reply (that is reveal 03).
 */
export function LiveTranscript({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const stream = useRef<Stream | null>(null);
  const shown = useRef("");

  useEffect(() => {
    const block = ref.current;
    if (!block) return;
    const previous = shown.current;
    shown.current = text;
    if (stream.current && text.startsWith(previous)) {
      stream.current.push(text.slice(previous.length));
      stream.current.finish();
      return;
    }
    let same = 0;
    while (same < previous.length && same < text.length && previous[same] === text[same]) same++;
    const kept = text.slice(0, same).search(/\S*$/);
    stream.current?.destroy();
    block.replaceChildren(document.createTextNode(text.slice(0, kept)));
    stream.current = streamWords(block);
    stream.current.push(text.slice(kept));
    stream.current.finish();
  }, [text]);

  useEffect(() => () => stream.current?.destroy(), []);

  return <span ref={ref} className={className} />;
}
