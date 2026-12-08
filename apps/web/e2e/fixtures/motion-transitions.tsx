import { IconSwap } from "@cadre/ui-web/icon-swap";
import { Checkmark, Copy } from "@cadre/ui-web/jiggicons";
import { LiveTranscript } from "@cadre/ui-web/live-transcript";
import { MagneticSlider } from "@cadre/ui-web/magnetic-slider";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { LoadingState } from "../../src/components/ai/primitives";
import "../../src/styles.css";

const LEVELS = ["minimal", "low", "medium", "high"];
const HEARD = "Book the venue for Thursday and send everyone the address";

function Fixture() {
  const [level, setLevel] = useState(2);
  const [copied, setCopied] = useState(false);
  const [heard, setHeard] = useState("");
  return (
    <main className="grid max-w-md gap-8 bg-background p-6 text-foreground">
      <MagneticSlider stops={LEVELS} index={level} label="Thinking" onChange={setLevel} />
      <output data-testid="level">{LEVELS[level]}</output>
      <button
        type="button"
        aria-label="Copy"
        data-testid="copy"
        onClick={() => setCopied((value) => !value)}
        className="grid size-7 place-items-center rounded-full"
      >
        <IconSwap
          state={copied ? "b" : "a"}
          a={<Copy size={14} />}
          b={<Checkmark size={14} variant="solid" />}
        />
      </button>
      <LoadingState label="Thinking" />
      <button
        type="button"
        data-testid="hear"
        onClick={() =>
          setHeard(
            HEARD.split(" ")
              .slice(0, heard.split(" ").filter(Boolean).length + 3)
              .join(" "),
          )
        }
      >
        Hear
      </button>
      <p data-testid="heard" className="text-sm text-muted-foreground">
        {heard ? <LiveTranscript text={heard} /> : null}
      </p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
