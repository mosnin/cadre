import type { Bot, GroupMember, Run } from "@cadre/contracts";
import { Button, NativeSelect, NativeSelectOption } from "@cadre/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { rpc } from "../lib/rpc";

type Runner = Awaited<ReturnType<typeof rpc.models.runner>>;
/** Both Electron and web render this same group-session control. */
export function GroupSessions({
  groupId,
  members,
  bots,
  onChanged,
}: {
  groupId: string;
  members: GroupMember[];
  bots: Bot[];
  onChanged: () => Promise<unknown>;
}) {
  const { t } = useLingui();
  const [runner, setRunner] = useState<Runner | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<string[]>([]);
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const [host, snapshot] = await Promise.all([
          rpc.models.runner(),
          rpc.threads.get({ groupId }),
        ]);
        if (!disposed) {
          setRunner(host);
          setRuns(snapshot.sessionRuns ?? snapshot.activeRuns ?? []);
        }
        if (!host.protocol && !host.error) return;
      } catch {
        if (!disposed)
          setRunner({
            available: false,
            runner: "Burst",
            protocol: null,
            models: [],
            error: t`Runner connection unavailable`,
          });
      }
      if (!disposed) timer = setTimeout(refresh, 1500);
    }
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [groupId, t]);
  async function change(botId: string, action: () => Promise<unknown>) {
    setPending((old) => [...old, botId]);
    setErrors((old) => ({ ...old, [botId]: "" }));
    try {
      await action();
      await onChanged();
      const snapshot = await rpc.threads.get({ groupId });
      setRuns(snapshot.sessionRuns ?? []);
    } catch (error) {
      setErrors((old) => ({
        ...old,
        [botId]: error instanceof Error ? error.message : t`Session update failed`,
      }));
    } finally {
      setPending((old) => old.filter((id) => id !== botId));
    }
  }
  if (!runner || (!runner.protocol && !runner.error)) return null;
  return (
    <section aria-label={t`Model sessions`} className="border-b border-border px-4 py-3">
      <div className="mb-2 text-xs text-muted-foreground">
        {runner.runner} · {runner.available ? t`Text sessions · Shared group context` : runner.error}
      </div>
      <div className="flex flex-wrap gap-3">
        {members.map((member) => {
          const bot = bots.find((b) => b.id === member.botId);
          const run = runs.find((r) => r.botId === member.botId);
          const active = Boolean(
            run &&
              [
                "queued",
                "leased",
                "running",
                "waiting_input",
                "waiting_approval",
                "waiting_takeover",
              ].includes(run.status),
          );
          const key =
            bot?.modelProvider && bot.modelId
              ? JSON.stringify([bot.modelProvider, bot.modelId])
              : "";
          const busy = pending.includes(member.botId);
          return (
            <div
              key={member.botId}
              data-testid={`model-session-${member.botId}`}
              className="min-w-56 flex-1 rounded-lg border border-border p-3"
            >
              <div className="mb-2 flex items-center justify-between gap-3">
                <span className="text-sm font-medium">@{member.name}</span>
                <span className="text-xs text-muted-foreground">{run?.status ?? t`Ready`}</span>
              </div>
              <NativeSelect
                aria-label={t`Model for ${member.name}`}
                value={key}
                disabled={busy || active || !runner.available}
                onChange={(e) => {
                  const pair = e.target.value
                    ? (JSON.parse(e.target.value) as [string, string])
                    : null;
                  void change(member.botId, () =>
                    rpc.bots.update({
                      botId: member.botId,
                      modelProvider: pair?.[0] ?? null,
                      modelId: pair?.[1] ?? null,
                    }),
                  );
                }}
              >
                <NativeSelectOption value="">{t`Select model`}</NativeSelectOption>
                {key && !runner.models.some((m) => JSON.stringify([m.provider, m.id]) === key) ? (
                  <NativeSelectOption value={key}>
                    {bot?.modelProvider} · {bot?.modelId}
                  </NativeSelectOption>
                ) : null}
                {runner.models.map((m) => (
                  <NativeSelectOption
                    key={JSON.stringify([m.provider, m.id])}
                    value={JSON.stringify([m.provider, m.id])}
                  >
                    {m.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <p className="mt-2 text-xs text-muted-foreground">
                {runner.models.find((m) => JSON.stringify([m.provider, m.id]) === key)?.readiness}
              </p>
              {run ? (
                <div
                  className="mt-2 text-xs text-muted-foreground"
                  data-testid="session-provenance"
                >
                  {run.modelProvider} · {run.modelId}
                  <span className="sr-only"> · {run.id}</span>
                </div>
              ) : null}
              {active && run ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  disabled={busy}
                  aria-label={t`Stop ${member.name}`}
                  onClick={() =>
                    void change(member.botId, () => rpc.threads.stop({ groupId, runId: run.id }))
                  }
                >
                  <Trans>Stop</Trans>
                </Button>
              ) : null}
              {errors[member.botId] || run?.error ? (
                <p role="alert" className="mt-2 text-xs text-destructive">
                  {errors[member.botId] || run?.error}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
