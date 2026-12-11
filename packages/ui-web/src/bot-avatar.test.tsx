import { orbSwatch } from "@cadre/core";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BotAvatar } from "./bot-avatar.js";

describe("BotAvatar", () => {
  it("draws the agent's face in its own colour", () => {
    const html = renderToString(<BotAvatar color="#3380FF" identity="maya" />);
    const { a, c } = orbSwatch("#3380FF");
    expect(html).toContain("data-agent-face");
    expect(html).toContain(a);
    expect(html).toContain(c);
    expect(html).toContain('aria-hidden="true"');
  });

  it("gives an agent from Admetos its ecosystem colours, whatever was picked", () => {
    const one = renderToString(
      <BotAvatar color="#3380FF" identity="local-1" admetosAgentId="agt_example" />,
    );
    const other = renderToString(
      <BotAvatar color="#26BF8C" identity="local-2" admetosAgentId="agt_example" />,
    );
    expect(one).toBe(other);
    expect(one).not.toContain(orbSwatch("#3380FF").a);
  });

  it("gives two agents two different faces", () => {
    const maya = renderToString(<BotAvatar color="#3380FF" identity="maya" />);
    const github = renderToString(<BotAvatar color="#26BF8C" identity="github" />);
    expect(maya).not.toBe(github);
  });

  it.each([
    ["running", "working"],
    ["waiting_takeover", "working"],
    ["queued", "working"],
    ["leased", "working"],
    ["waiting_input", "idle"],
    ["paused", "paused"],
    ["idle", "idle"],
    [undefined, "idle"],
  ])("maps run status %s to the face's %s", (status, state) => {
    const html = renderToString(<BotAvatar color="#3380FF" status={status} />);
    expect(html).toContain(`data-state="${state}"`);
  });

  it("keeps the exact box and never draws a canvas on the server", () => {
    const small = renderToString(<BotAvatar color="#3380FF" size={16} />);
    const large = renderToString(<BotAvatar color="#3380FF" size={96} />);
    expect(small).toContain("width:16px");
    expect(large).toContain("width:96px");
    expect(large).not.toContain("<canvas");
  });

  it("names the face only when it stands alone", () => {
    const html = renderToString(<BotAvatar color="#3380FF" label="Maya" />);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Maya"');
  });

  it("falls back rather than drawing a colour it cannot read", () => {
    const html = renderToString(<BotAvatar color="not a colour" />);
    expect(html).toContain("data-agent-face");
    expect(html).not.toContain("NaN");
  });
});
