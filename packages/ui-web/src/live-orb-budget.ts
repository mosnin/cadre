/**
 * A browser allows only a handful of WebGL contexts, so at most `limit` orbs
 * draw live at once. An orb that cannot get a slot waits; when a slot is
 * released, only waiting orbs are told, so a release never makes a holder
 * give its slot back and claim it again (that loop starved React of every
 * other update).
 */
export interface LiveOrbBudget {
  /** Ask for a slot. `onGranted` runs now or once a slot frees. Returns the release. */
  request(onGranted: () => void): () => void;
}

export function createLiveOrbBudget(limit: number): LiveOrbBudget {
  let held = 0;
  const waiting: Array<() => void> = [];

  function grantNext() {
    while (held < limit && waiting.length > 0) {
      const next = waiting.shift();
      if (!next) break;
      held += 1;
      next();
    }
  }

  return {
    request(onGranted) {
      let state: "waiting" | "holding" | "done" = "waiting";
      const grant = () => {
        state = "holding";
        onGranted();
      };
      waiting.push(grant);
      grantNext();
      return () => {
        if (state === "holding") {
          held -= 1;
          state = "done";
          grantNext();
          return;
        }
        if (state === "waiting") {
          const index = waiting.indexOf(grant);
          if (index >= 0) waiting.splice(index, 1);
          state = "done";
        }
      };
    },
  };
}
