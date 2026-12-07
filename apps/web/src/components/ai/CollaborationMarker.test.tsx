import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActiveBotGlyph, CollaborationMarker } from "./CollaborationMarker";

const render = renderToString;

describe("collaboration transcript markers", () => {
  it("shows a left-aligned peer event with its avatar and full label", () => {
    const html = render(
      <CollaborationMarker
        ariaLabel="Message from Research"
        name="Research"
        identity="research"
        label="Message from Research"
        onClick={() => undefined}
      />,
    );

    expect(html).toContain('data-testid="peer-receipt-chip"');
    expect(html).toContain('aria-label="Message from Research"');
    expect(html).toContain('class="flex justify-start"');
    expect(html).toContain('class="inline-flex max-w-full');
    expect(html).toContain('class="truncate"');
    expect(html).toContain("cadre-honey");
    expect(html).toContain(">R</text>");
    expect(html).toContain("Message from Research");
    expect(html).not.toContain("{peer}");
  });

  it("animates the active bot glyph from its run status", () => {
    const html = render(
      <ActiveBotGlyph
        bots={[{ botId: "research", name: "Research", color: "#14B8A6", status: "running" }]}
        label="Research is working"
      />,
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('data-working="true"');
    expect(html).toContain("cadre-honey");
  });
});
