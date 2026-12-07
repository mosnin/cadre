import type { RunStatus } from "@cadre/contracts";

export const ACTIVE_RUN_STATUSES = [
  "queued",
  "leased",
  "running",
  "waiting_input",
  "waiting_takeover",
] as const satisfies readonly RunStatus[];
const TERMINAL: RunStatus[] = ["completed", "failed", "cancelled"];

const allowed: Record<RunStatus, RunStatus[]> = {
  queued: ["leased", "cancelled"],
  leased: ["running", "queued", "cancelled"],
  // running -> queued is a budget segment: the run keeps its identity and continues on a
  // fresh budget. waiting -> failed is an unattended wait that nobody answered in time.
  running: [
    "waiting_input",
    "waiting_takeover",
    "completed",
    "failed",
    "cancelled",
    "leased",
    "queued",
  ],
  waiting_input: ["queued", "leased", "cancelled", "failed"],
  waiting_takeover: ["queued", "leased", "cancelled", "failed"],
  completed: [],
  failed: ["queued"],
  cancelled: [],
};

export function canTransition(from: RunStatus, to: RunStatus): boolean {
  return allowed[from]?.includes(to) ?? false;
}

export function assertTransition(from: RunStatus, to: RunStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`Illegal run transition ${from} -> ${to}`);
  }
}

/**
 * A bot's listed status while its agent authority has paused it. It stands in
 * for the run status because a paused bot runs nothing until a person resumes it.
 */
export const PAUSED_BOT_STATUS = "paused";

export function isActive(status: RunStatus): boolean {
  return (ACTIVE_RUN_STATUSES as readonly RunStatus[]).includes(status);
}

export function isTerminal(status: RunStatus): boolean {
  return TERMINAL.includes(status);
}

export function nextFence(current: number): number {
  return current + 1;
}
