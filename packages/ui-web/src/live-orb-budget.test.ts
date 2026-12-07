import { describe, expect, it } from "vitest";
import { createLiveOrbBudget } from "./live-orb-budget.js";

describe("live orb budget", () => {
  it("grants up to the limit and queues the rest", () => {
    const budget = createLiveOrbBudget(2);
    const granted: string[] = [];
    budget.request(() => granted.push("a"));
    const releaseB = budget.request(() => granted.push("b"));
    budget.request(() => granted.push("c"));
    expect(granted).toEqual(["a", "b"]);
    releaseB();
    expect(granted).toEqual(["a", "b", "c"]);
  });

  it("does not disturb holders when a slot is released", () => {
    const budget = createLiveOrbBudget(3);
    const grants = new Map<string, number>();
    const take = (id: string) => budget.request(() => grants.set(id, (grants.get(id) ?? 0) + 1));
    take("a");
    take("b");
    const releaseC = take("c");
    releaseC();
    releaseC();
    expect([...grants.entries()]).toEqual([
      ["a", 1],
      ["b", 1],
      ["c", 1],
    ]);
  });

  it("forgets a waiter that leaves before it is granted", () => {
    const budget = createLiveOrbBudget(1);
    const granted: string[] = [];
    const releaseA = budget.request(() => granted.push("a"));
    const releaseB = budget.request(() => granted.push("b"));
    budget.request(() => granted.push("c"));
    releaseB();
    releaseA();
    expect(granted).toEqual(["a", "c"]);
  });
});
