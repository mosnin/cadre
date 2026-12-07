import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BotAvatar } from "./bot-avatar.js";
import { HoneyCell } from "./honey-cell.js";

describe("BotAvatar", () => {
  it("draws the agent as a honey cell with its initials", () => {
    const html = renderToString(<BotAvatar name="Maya Chen" identity="maya" />);
    expect(html).toContain("cadre-honey");
    expect(html).toContain('data-honey-tone="honey"');
    expect(html).toContain("var(--honey-from)");
    expect(html).toContain(">MC</text>");
    expect(html).toContain("pointer-events-none");
  });

  it("tells two agents apart by their initials, not their colour", () => {
    const maya = renderToString(<BotAvatar name="Maya" identity="maya" />);
    const github = renderToString(<BotAvatar name="GitHub Bot" identity="github" />);
    expect(maya).toContain(">M</text>");
    expect(github).toContain(">GB</text>");
  });

  it.each([
    ["running", "speaking"],
    ["waiting_takeover", "speaking"],
    ["waiting_input", "listening"],
    ["queued", "connecting"],
    ["leased", "connecting"],
    ["paused", "muted"],
    ["idle", "idle"],
    [undefined, "idle"],
  ])("maps run status %s to the %s state", (status, state) => {
    const html = renderToString(<BotAvatar name="Maya" status={status} />);
    expect(html).toContain(`data-avatar-state="${state}"`);
  });

  it("marks a run in flight and breathes until the orb can play", () => {
    const working = renderToString(<BotAvatar name="Maya" size={20} status="running" />);
    const idle = renderToString(<BotAvatar name="Maya" size={20} status="idle" />);
    expect(working).toContain('data-working="true"');
    expect(working).toContain('data-halo="true"');
    expect(idle).not.toContain('data-working="true"');
    expect(idle).not.toContain("data-halo");
  });

  it("draws a paused agent without its colour", () => {
    const html = renderToString(<BotAvatar name="Maya" status="paused" />);
    expect(html).toContain('data-honey-tone="muted"');
    expect(html).not.toContain("var(--honey-from)");
    expect(html).toContain("fill-muted-foreground");
  });

  it("never draws a canvas at rest", () => {
    const html = renderToString(<BotAvatar name="Maya" size={82} />);
    expect(html).not.toContain("<canvas");
  });
});

describe("HoneyCell", () => {
  it("stretches one initial and two initials to their own widths", () => {
    expect(renderToString(<HoneyCell name="Q" />)).toContain('textLength="4.6"');
    expect(renderToString(<HoneyCell name="Quinn Ops" />)).toContain('textLength="8.4"');
  });

  it("keeps an emoji initial whole", () => {
    expect(renderToString(<HoneyCell name="🐝 Hive" />)).toContain(">🐝H</text>");
  });

  it("draws no text when there are no initials", () => {
    expect(renderToString(<HoneyCell name="" />)).not.toContain("<text");
  });

  it("gives each cell its own gradient ids", () => {
    const html = renderToString(
      <>
        <HoneyCell name="A" />
        <HoneyCell name="B" />
      </>,
    );
    const ids = [...html.matchAll(/linearGradient id="([^"]+)"/g)].map((match) => match[1]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });
});
