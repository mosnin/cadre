import { renderToString as render } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GroupAvatar } from "./group-avatar.js";

describe("GroupAvatar", () => {
  it("renders fallback squad icon when no members provided", () => {
    const html = render(<GroupAvatar members={[]} />);
    expect(html).toContain("<svg");
  });

  it("renders an empty group as a muted cell", () => {
    const html = render(<GroupAvatar members={[]} />);
    expect(html).toContain('data-honey-tone="muted"');
  });

  it("renders single BotAvatar when 1 member", () => {
    const html = render(<GroupAvatar members={[{ name: "Harry", color: "#8B5CF6" }]} />);
    expect(html).toContain("cadre-honey");
    expect(html).toContain(">H</text>");
  });

  it("renders 2 overlapping bot avatars for 2 members", () => {
    const html = render(
      <GroupAvatar
        members={[
          { name: "Sherlock", color: "#8B5CF6" },
          { name: "Elon", color: "#06B6D4" },
        ]}
      />,
    );
    const count = (html.match(/data-working=/g) || []).length;
    expect(count).toBe(2);
    expect(html).toContain('data-working="false"');
    expect(html).toContain("bg-background");
    expect(html).toContain("mask-image");
    expect(html).not.toContain("rounded-full");
    expect(html).not.toContain("box-shadow");
    expect(html).not.toContain("var(--accent)");
  });

  it("keeps rail-sized pair cells large enough for the live fill", () => {
    const html = render(
      <GroupAvatar
        size={28}
        members={[
          { name: "Sherlock", color: "#8B5CF6" },
          { name: "Elon", color: "#06B6D4" },
        ]}
      />,
    );
    expect(html).toContain("width:20px");
    expect(html).toContain("height:20px");
  });

  it("renders a working member inside a group avatar", () => {
    const html = render(
      <GroupAvatar
        members={[
          { name: "Sherlock", color: "#8B5CF6", status: "running" },
          { name: "Elon", color: "#06B6D4", status: "idle" },
        ]}
      />,
    );
    expect(html).toContain('data-working="true"');
    expect(html).toContain('data-avatar-state="speaking"');
  });

  it("renders 3 mini bot avatars for 3 members", () => {
    const html = render(
      <GroupAvatar
        members={[
          { name: "Sherlock", color: "#8B5CF6" },
          { name: "Elon", color: "#06B6D4" },
          { name: "Penny", color: "#EC4899" },
        ]}
      />,
    );
    const count = (html.match(/data-working=/g) || []).length;
    expect(count).toBe(3);
  });

  it("renders 2 mini avatars + overflow count for 4+ members", () => {
    const html = render(
      <GroupAvatar
        members={[
          { name: "Sherlock", color: "#8B5CF6" },
          { name: "Elon", color: "#06B6D4" },
          { name: "Penny", color: "#EC4899" },
          { name: "Harry", color: "#10B981" },
        ]}
      />,
    );
    expect(html).toContain(">+2</text>");
    expect(html).toContain('data-honey-tone="muted"');
  });
});
