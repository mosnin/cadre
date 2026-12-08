import { describe, expect, it } from "vitest";
import { spaceLink } from "./space-link";

describe("spaceLink", () => {
  it("ignores links without a space", () => {
    expect(spaceLink({ pathname: "/app/bot-1", search: "?routine=r1", hash: "" }, "s1")).toBeNull();
  });

  it("switches to another space and keeps the rest of the address", () => {
    expect(
      spaceLink({ pathname: "/app/bot-1", search: "?routine=r1&space=s2", hash: "#x" }, "s1"),
    ).toEqual({ spaceId: "s2", path: "/app/bot-1?routine=r1#x", switches: true });
  });

  it("only tidies the address when the space is already selected", () => {
    expect(spaceLink({ pathname: "/app/g/g1", search: "?space=s1", hash: "" }, "s1")).toEqual({
      spaceId: "s1",
      path: "/app/g/g1",
      switches: false,
    });
  });
});
