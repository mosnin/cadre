"use client";
// beui.dev/components/agents/tool-approval

import { playIconSound, usePlayWhen } from "@cadre/ui-web/icon-play";
import {
  Checkmark,
  ChevronDown,
  Dismiss,
  ErrorCircle,
  ShieldCheckmark,
  SpinnerArc,
} from "@cadre/ui-web/jiggicons";
import { motion, useReducedMotion } from "motion/react";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { AgentCode, type AgentCodeLanguage } from "./agent-code";
import { AgentDisclosure } from "./agent-disclosure";
import { EASE_OUT, SPRING_PRESS, SPRING_SWAP } from "./support/ease";
import { cn } from "./support/utils";

export type ToolApprovalStatus =
  | "inactive"
  | "pending"
  | "approving"
  | "approved"
  | "denied"
  | "running"
  | "complete"
  | "error";

export interface ToolApprovalParameter {
  id: string;
  label: ReactNode;
  value: ReactNode;
}

export interface ToolApprovalCodeProps {
  code: string;
  language?: AgentCodeLanguage;
  className?: string;
}

export interface ToolApprovalProps {
  tool: ReactNode;
  approveLabel?: string;
  alwaysLabel?: string;
  denyLabel?: string;
  detailsLabel?: string;
  statusLabel?: string;
  title?: ReactNode;
  description?: ReactNode;
  parameters?: ToolApprovalParameter[];
  status?: ToolApprovalStatus;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  onApprove?: () => void;
  onAlwaysAllow?: () => void;
  onDeny?: () => void;
  className?: string;
}

function getStatusCopy(status: ToolApprovalStatus) {
  if (status === "approving") return "Approving";
  if (status === "approved") return "Approved";
  if (status === "denied") return "Denied";
  if (status === "running") return "Running";
  if (status === "complete") return "Completed";
  if (status === "error") return "Failed";
  return "Approval required";
}

function getStatusBadgeClass(status: ToolApprovalStatus) {
  if (status === "pending") {
    return "border-border bg-muted text-foreground";
  }
  if (status === "approving" || status === "running") {
    return "border-border bg-muted text-muted-foreground";
  }
  if (status === "approved" || status === "complete") {
    return "border-border bg-muted text-foreground";
  }
  return "border-border bg-muted text-muted-foreground";
}

export function ToolApprovalCode({ code, language = "bash", className }: ToolApprovalCodeProps) {
  return (
    <AgentCode
      code={code}
      language={language}
      className={cn(
        // Parameter values sit in a narrow grid column with nowhere to scroll
        // on touch, so they wrap instead of clipping (as ToolResultOutput does).
        "whitespace-pre-wrap break-words rounded-lg border border-border/50 bg-muted/30 px-2.5 py-2",
        className,
      )}
    />
  );
}

export function ToolApproval({
  tool,
  approveLabel = "Allow once",
  alwaysLabel = "Always allow",
  denyLabel = "Deny",
  detailsLabel = "View details",
  statusLabel,
  title = "Allow this tool to run?",
  description,
  parameters = [],
  status = "pending",
  open,
  defaultOpen = false,
  onOpenChange,
  onApprove,
  onAlwaysAllow,
  onDeny,
  className,
}: ToolApprovalProps) {
  const reduce = useReducedMotion() ?? false;
  const baseId = useId();
  const detailsId = `${baseId}-details`;
  const previousStatus = useRef(status);
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const currentOpen = open ?? internalOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (open === undefined) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange, open],
  );
  const busy = status === "approving" || status === "running";
  const pending = status === "pending";
  const error = status === "error";
  const approvedRef = usePlayWhen(status === "approved");

  useEffect(() => {
    if (previousStatus.current === "pending" && status !== "pending") {
      setOpen(false);
    }
    previousStatus.current = status;
  }, [setOpen, status]);

  return (
    <div
      data-state={status}
      aria-busy={busy}
      className={cn(
        "w-full overflow-hidden rounded-2xl border border-border/60 bg-muted/20 text-sm",
        className,
      )}
    >
      <div className="flex items-start gap-3 p-4">
        <span
          aria-hidden="true"
          className={cn(
            "mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl border border-border/60 bg-background text-muted-foreground",
            error && "text-destructive",
          )}
        >
          {busy ? (
            <SpinnerArc animate="none" className={cn("size-4", !reduce && "animate-spin")} />
          ) : error ? (
            <ErrorCircle animate="none" className="size-4" />
          ) : status === "denied" ? (
            <Dismiss animate="none" className="size-4" />
          ) : status === "approved" || status === "complete" ? (
            <Checkmark ref={approvedRef} animate="none" className="size-4" />
          ) : (
            <ShieldCheckmark animate="none" className="size-4" />
          )}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="font-medium text-foreground">{title}</div>
              <div className="mt-0.5 truncate font-mono text-xs text-muted-foreground">{tool}</div>
            </div>
            <span
              className={cn(
                "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors",
                getStatusBadgeClass(status),
              )}
            >
              {statusLabel ?? getStatusCopy(status)}
            </span>
          </div>
          {description ? (
            <p className="mt-2 leading-5 text-muted-foreground">{description}</p>
          ) : null}

          {parameters.length ? (
            <button
              type="button"
              aria-expanded={currentOpen}
              aria-controls={detailsId}
              onClick={() => setOpen(!currentOpen)}
              className="mt-2 inline-flex min-h-11 items-center gap-1 rounded-md text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {detailsLabel}
              <motion.span
                aria-hidden="true"
                animate={{ rotate: currentOpen ? 180 : 0 }}
                transition={reduce ? { duration: 0 } : SPRING_SWAP}
              >
                <ChevronDown animate="none" className="size-3.5" />
              </motion.span>
            </button>
          ) : null}
        </div>
      </div>

      <AgentDisclosure id={detailsId} open={currentOpen}>
        <dl className="mx-4 mb-4 grid gap-2 rounded-xl border border-border/50 bg-background/70 p-3">
          {parameters.map((parameter) => (
            <div key={parameter.id} className="grid grid-cols-1 items-center gap-3 text-xs">
              <dt className="text-muted-foreground">{parameter.label}</dt>
              <dd className="min-w-0 break-words font-mono text-foreground/85">
                {parameter.value}
              </dd>
            </div>
          ))}
        </dl>
      </AgentDisclosure>

      {pending ? (
        <motion.div
          initial={false}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduce ? 0.12 : 0.22, ease: EASE_OUT }}
          data-testid="approval-actions"
          className="flex flex-col items-stretch gap-2 border-t border-border/60 px-4 py-3"
        >
          <motion.button
            type="button"
            onClick={() => {
              playIconSound(ShieldCheckmark);
              onApprove?.();
            }}
            whileTap={reduce ? undefined : { scale: 0.97 }}
            transition={SPRING_PRESS}
            className="min-h-11 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            {approveLabel}
          </motion.button>
          {onAlwaysAllow ? (
            <motion.button
              type="button"
              onClick={() => {
                playIconSound(ShieldCheckmark);
                onAlwaysAllow();
              }}
              whileTap={reduce ? undefined : { scale: 0.97 }}
              transition={SPRING_PRESS}
              className="min-h-11 rounded-xl border border-border/60 bg-background px-4 py-2 text-sm font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              {alwaysLabel}
            </motion.button>
          ) : null}
          <button
            type="button"
            onClick={onDeny}
            className="min-h-11 rounded-xl px-4 py-2 text-sm font-medium text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {denyLabel}
          </button>
        </motion.div>
      ) : null}
    </div>
  );
}
