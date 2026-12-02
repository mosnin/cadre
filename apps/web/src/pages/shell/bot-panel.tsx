import type {
  Bot,
  CreateBotInput,
  Me,
  ModelCatalogEntry,
  ModelCredential,
  ThinkingLevel,
  VoiceInfo,
} from "@cadre/contracts";
import {
  BOT_DESCRIPTION_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  BOT_TITLE_MAX_LENGTH,
} from "@cadre/contracts";
import { ORB_PRESETS } from "@cadre/core";
import {
  BotAvatar,
  Button,
  Input,
  NativeSelect,
  NativeSelectOption,
  Switch,
  Textarea,
  Toggle,
} from "@cadre/ui-web";
import { Disclosure } from "@cadre/ui-web/components/ui/disclosure";
import { t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Plus, X } from "lucide-react";
import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { ElasticRangeSlider } from "../../components/ElasticRangeSlider";
import { rpc } from "../../lib/rpc";
import { thinkingSliderIndex } from "../../lib/thinking-slider";

const ScratchpadSection = lazy(() =>
  import("../ScratchpadSection").then((module) => ({ default: module.ScratchpadSection })),
);

const fieldLabelClass = "mt-4 block text-[14px] text-muted-foreground";

function ComputerModePicker({
  value,
  onChange,
  allowTextOnly = false,
}: {
  value: Bot["computerMode"];
  onChange: (value: Bot["computerMode"]) => void;
  allowTextOnly?: boolean;
}) {
  return (
    <div className="mt-4">
      <div className="text-[14px] text-muted-foreground">
        <Trans>Computer</Trans>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {(["team", "dedicated"] as const).map((mode) => (
          <Toggle
            key={mode}
            variant="outline"
            pressed={value === mode}
            onPressedChange={(pressed) => {
              if (pressed) onChange(mode);
            }}
            className="capitalize aria-pressed:border-foreground/40 aria-pressed:text-foreground"
          >
            {mode === "team" ? <Trans>Team</Trans> : <Trans>Private</Trans>}
          </Toggle>
        ))}
        {allowTextOnly && (
          <Toggle
            variant="outline"
            pressed={value === "none"}
            onPressedChange={(pressed) => {
              if (pressed) onChange("none");
            }}
          >
            <Trans>Text only</Trans>
          </Toggle>
        )}
      </div>
    </div>
  );
}

export function CreateBotForm({
  onCreate,
  onCancel,
}: {
  onCreate: (
    input: Pick<CreateBotInput, "name" | "title" | "description" | "computerMode" | "textModel">,
  ) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  const ids = useId();
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [computerMode, setComputerMode] = useState<Bot["computerMode"]>("team");
  const [models, setModels] = useState<Awaited<ReturnType<typeof rpc.models.runner>>["models"]>([]);
  const [modelKey, setModelKey] = useState("");
  const selected = models.find((model) => modelOptionKey(model.provider, model.id) === modelKey);
  useEffect(() => {
    let active = true;
    void rpc.models
      .runner()
      .then((runner) => {
        if (active && runner.available) setModels(runner.models);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    if (!name.trim() || submittingRef.current || (computerMode === "none" && !selected)) return;
    submittingRef.current = true;
    setError(null);
    setSubmitting(true);
    try {
      await onCreate({
        name: name.trim(),
        title: title.trim(),
        description: description.trim(),
        computerMode,
        textModel:
          computerMode === "none" && selected
            ? { provider: selected.provider, id: selected.id }
            : undefined,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Could not create bot`);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <span className="text-[13.5px] text-muted-foreground">
          <Trans>New agent</Trans>
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t`Cancel new agent`}
          disabled={submitting}
          onClick={onCancel}
        >
          <X size={16} strokeWidth={1.8} />
        </Button>
      </div>
      {error ? (
        <p
          role="alert"
          data-testid="create-bot-error"
          className="mb-3 text-[13px] text-destructive"
        >
          {error}
        </p>
      ) : null}
      <label htmlFor={`${ids}-name`} className="mt-6 block text-[14px] text-muted-foreground">
        <Trans>Name</Trans>
        <Input
          id={`${ids}-name`}
          value={name}
          maxLength={BOT_NAME_MAX_LENGTH}
          onChange={(e) => setName(e.target.value)}
          placeholder={t`Name this agent`}
          className="mt-2"
        />
      </label>
      <label htmlFor={`${ids}-description`} className={fieldLabelClass}>
        <Trans>Purpose</Trans>
        <Textarea
          id={`${ids}-description`}
          value={description}
          maxLength={BOT_DESCRIPTION_MAX_LENGTH}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t`What should this agent help with?`}
          rows={4}
          className="mt-2"
        />
      </label>
      <Disclosure
        className="mt-6 text-sm text-muted-foreground"
        summary={<Trans>Advanced settings</Trans>}
      >
        <label htmlFor={`${ids}-title`} className={fieldLabelClass}>
          <Trans>Title</Trans>
          <Input
            id={`${ids}-title`}
            value={title}
            maxLength={BOT_TITLE_MAX_LENGTH}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t`Describe what this bot does`}
            className="mt-2"
          />
        </label>
        <ComputerModePicker
          value={computerMode}
          onChange={setComputerMode}
          allowTextOnly={models.length > 0}
        />
        {computerMode === "none" && (
          <NativeSelect
            aria-label={t`Model`}
            value={modelKey}
            onChange={(e) => setModelKey(e.target.value)}
            className="mt-2 w-full"
          >
            <NativeSelectOption value="">{t`Select model`}</NativeSelectOption>
            {models.map((m) => (
              <NativeSelectOption
                key={modelOptionKey(m.provider, m.id)}
                value={modelOptionKey(m.provider, m.id)}
              >
                {m.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
      </Disclosure>
      <Button
        className="mt-5"
        disabled={!name.trim() || submitting || (computerMode === "none" && !selected)}
        onClick={() => void handleSubmit()}
      >
        {submitting ? <Trans>Creating…</Trans> : <Trans>Create agent</Trans>}
      </Button>
    </div>
  );
}

export function BotSettings({
  bot,
  memoryProviderConfigured,
  onSave,
  onExport,
  onStartComputer,
  onClear,
}: {
  bot: Bot;
  memoryProviderConfigured: boolean;
  onSave: (patch: {
    name?: string;
    title?: string;
    description?: string;
    instructions?: string;
    color?: string;
    computerMode: Bot["computerMode"];
    memoryScope?: "isolated" | "shared" | null;
    autoSpeak?: boolean;
    voiceId?: string | null;
    modelProvider?: string | null;
    modelId?: string | null;
    thinkingLevel?: ThinkingLevel | null;
  }) => Promise<void>;
  onExport: () => Promise<void>;
  onStartComputer: () => Promise<void>;
  onClear: () => void;
}) {
  const { t } = useLingui();
  const ids = useId();
  const [name, setName] = useState(bot.name);
  const [title, setTitle] = useState(bot.title);
  const [description, setDescription] = useState(bot.description);
  const [color, setColor] = useState(bot.color);
  const [computerMode, setComputerMode] = useState(bot.computerMode);
  const [memoryScope, setMemoryScope] = useState(bot.memoryScope);
  const [autoSpeak, setAutoSpeak] = useState(bot.autoSpeak);
  const [voiceId, setVoiceId] = useState(bot.voiceId ?? "");
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [modelKey, setModelKey] = useState(
    bot.modelProvider && bot.modelId ? modelOptionKey(bot.modelProvider, bot.modelId) : "",
  );
  const [thinkingLevel, setThinkingLevel] = useState(bot.thinkingLevel ?? "");
  const [credentials, setCredentials] = useState<ModelCredential[]>([]);
  const [catalog, setCatalog] = useState<ModelCatalogEntry[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [modelMetaReady, setModelMetaReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [startRequired, setStartRequired] = useState(false);

  async function exportWorkspace(startComputer = false) {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    let started = false;
    try {
      if (startComputer) {
        await onStartComputer();
        started = true;
      }
      await onExport();
      setStartRequired(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : t`Could not export bot`;
      setExportError(message);
      // Only an explicit click starts a stopped persistent computer.
      setStartRequired(
        message === "Start computer to access current files" || (startComputer && !started),
      );
    } finally {
      setExporting(false);
    }
  }

  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void rpc.voice
      .voices({})
      .then(setVoices)
      .catch(() => setVoices([]));
    void Promise.all([rpc.models.credentials(), rpc.models.list(), rpc.me()])
      .then(([nextCredentials, nextCatalog, nextMe]) => {
        setCredentials(nextCredentials);
        setCatalog(nextCatalog);
        setMe(nextMe);
        // Only mark ready on success — a failed catalog load must not clear
        // an existing thinkingLevel override on save.
        setModelMetaReady(true);
      })
      .catch(() => undefined);
  }, []);

  const connectedOptions: Array<{
    key: string;
    provider: string;
    modelId: string;
    label: string;
  }> = [];
  const seenOptions = new Set<string>();
  for (const credential of credentials) {
    const providerModels = catalog.filter(
      (entry) => entry.provider === credential.provider && !entry.placeholder,
    );
    const credentialInCatalog = Boolean(
      credential.modelId && providerModels.some((entry) => entry.id === credential.modelId),
    );
    // Catalog providers expand to every model for that connection. Free-form
    // credentials (model id not in the catalog) stay a single connected pair.
    const options =
      credential.modelId && !credentialInCatalog
        ? [
            {
              key: modelOptionKey(credential.provider, credential.modelId),
              provider: credential.provider,
              modelId: credential.modelId,
              label: `${credential.label} · ${credential.modelId}`,
            },
          ]
        : providerModels.map((entry) => ({
            key: modelOptionKey(entry.provider, entry.id),
            provider: entry.provider,
            modelId: entry.id,
            label: `${entry.providerName ?? entry.provider} · ${entry.label}`,
          }));
    for (const option of options) {
      if (seenOptions.has(option.key)) continue;
      seenOptions.add(option.key);
      connectedOptions.push(option);
    }
  }

  const effectiveProvider = modelKey
    ? parseModelOptionKey(modelKey)?.provider
    : (me?.defaultProvider ?? null);
  const effectiveModelId = modelKey
    ? parseModelOptionKey(modelKey)?.modelId
    : (me?.defaultModel ?? null);
  const effectiveEntry =
    effectiveProvider && effectiveModelId
      ? catalog.find(
          (entry) => entry.provider === effectiveProvider && entry.id === effectiveModelId,
        )
      : undefined;
  const thinkingOptions = (effectiveEntry?.thinkingLevels ?? []).filter((level) => level !== "off");

  return (
    <div data-testid="bot-settings">
      <div className="flex justify-center">
        {/* Draws the colour being chosen, not the saved one, so the swatches
            below are a preview rather than a promise. */}
        <BotAvatar color={color} identity={bot.id} size={64} status={bot.status} />
      </div>
      <fieldset className="mt-4">
        <legend className="sr-only">
          <Trans>Colour</Trans>
        </legend>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {ORB_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              aria-label={preset.id}
              aria-pressed={preset.color.toLowerCase() === color.toLowerCase()}
              onClick={() => setColor(preset.color)}
              data-testid={`bot-color-${preset.id}`}
              className="size-6 rounded-full ring-offset-2 ring-offset-background aria-pressed:ring-2 aria-pressed:ring-foreground"
              style={{ background: preset.color }}
            />
          ))}
          <label
            className="grid size-6 place-items-center rounded-full border border-dashed border-muted-foreground/60 text-muted-foreground"
            title={t`Custom colour`}
          >
            <Plus size={13} aria-hidden="true" />
            <input
              type="color"
              value={color}
              aria-label={t`Custom colour`}
              onChange={(event) => setColor(event.target.value)}
              className="sr-only"
            />
          </label>
        </div>
      </fieldset>
      <label htmlFor={`${ids}-name`} className="mt-6 block text-[14px] text-muted-foreground">
        <Trans>Name</Trans>
        <Input
          id={`${ids}-name`}
          value={name}
          maxLength={BOT_NAME_MAX_LENGTH}
          onChange={(e) => setName(e.target.value)}
          className="mt-2"
        />
      </label>
      <label htmlFor={`${ids}-title`} className={fieldLabelClass}>
        <Trans>Title</Trans>
        <Input
          id={`${ids}-title`}
          value={title}
          maxLength={BOT_TITLE_MAX_LENGTH}
          onChange={(e) => setTitle(e.target.value)}
          className="mt-2"
        />
      </label>
      <label htmlFor={`${ids}-description`} className={fieldLabelClass}>
        <Trans>Description</Trans>
        <Textarea
          id={`${ids}-description`}
          value={description}
          maxLength={BOT_DESCRIPTION_MAX_LENGTH}
          onChange={(e) => setDescription(e.target.value)}
          rows={4}
          className="mt-2"
        />
      </label>
      <Disclosure
        data-testid="bot-settings-advanced"
        className="group mt-5"
        summary={
          <span className="text-muted-foreground">
            <Trans>Advanced</Trans>
          </span>
        }
      >
        {bot.computerMode === "none" ? (
          <p>
            <Trans>Text only</Trans>
          </p>
        ) : (
          <ComputerModePicker value={computerMode} onChange={setComputerMode} />
        )}
        <Suspense fallback={null}>
          <ScratchpadSection botId={bot.id} />
        </Suspense>
        <label htmlFor={`${ids}-model`} className={fieldLabelClass}>
          <Trans>Model</Trans>
          <NativeSelect
            id={`${ids}-model`}
            className="mt-2 w-full"
            value={modelKey}
            onChange={(event) => {
              setModelKey(event.target.value);
              setThinkingLevel("");
            }}
          >
            <NativeSelectOption value="">
              {t`Space default`}
              {me?.defaultModel
                ? ` (${catalogLabel(catalog, me.defaultProvider, me.defaultModel) ?? me.defaultModel})`
                : ""}
            </NativeSelectOption>
            {modelKey && !connectedOptions.some((option) => option.key === modelKey) ? (
              <NativeSelectOption value={modelKey}>
                {parseModelOptionKey(modelKey)?.modelId ?? modelKey}
              </NativeSelectOption>
            ) : null}
            {connectedOptions.map((option) => (
              <NativeSelectOption key={option.key} value={option.key}>
                {option.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        {thinkingOptions.length ? (
          <div className="mt-4" data-testid="bot-thinking-slider">
            <ElasticRangeSlider
              key={thinkingOptions.join(":")}
              min={1}
              max={thinkingOptions.length}
              step={1}
              value={thinkingSliderIndex(thinkingOptions, thinkingLevel) + 1}
              label={t`Thinking`}
              onValueInput={(next) => {
                const level = thinkingOptions[next - 1];
                if (level) setThinkingLevel(level);
              }}
            />
          </div>
        ) : null}
        {memoryProviderConfigured ? (
          <div className="mt-4 text-[14px] text-muted-foreground">
            <Trans>Memory scope</Trans>
            <div className="mt-2 flex gap-2">
              {(
                [
                  { value: null, label: t`Inherit default` },
                  { value: "isolated" as const, label: t`Isolated` },
                  { value: "shared" as const, label: t`Shared` },
                ] satisfies Array<{ value: "isolated" | "shared" | null; label: string }>
              ).map((option) => (
                <Toggle
                  key={option.label}
                  variant="outline"
                  size="sm"
                  pressed={memoryScope === option.value}
                  onPressedChange={(pressed) => {
                    if (pressed) setMemoryScope(option.value);
                  }}
                  className="flex-1 aria-pressed:border-foreground/40 aria-pressed:text-foreground"
                >
                  {option.label}
                </Toggle>
              ))}
            </div>
          </div>
        ) : null}
        <label
          htmlFor={`${ids}-auto-speak`}
          className="mt-5 flex cursor-pointer items-center gap-3 text-[14px] text-foreground/75"
        >
          <Switch
            id={`${ids}-auto-speak`}
            checked={autoSpeak}
            onCheckedChange={(checked) => setAutoSpeak(checked)}
          />
          <Trans>Read replies aloud</Trans>
        </label>
        {voices.length ? (
          <label htmlFor={`${ids}-voice`} className={fieldLabelClass}>
            <Trans>Voice</Trans>
            <NativeSelect
              id={`${ids}-voice`}
              className="mt-2 w-full"
              value={voiceId}
              onChange={(event) => setVoiceId(event.target.value)}
            >
              <NativeSelectOption value="">{t`Account default`}</NativeSelectOption>
              {voices.map((voice) => (
                <NativeSelectOption key={voice.id} value={voice.id}>
                  {voice.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
        ) : null}
      </Disclosure>
      {error ? <p className="mt-2 text-[13px] text-destructive">{error}</p> : null}
      <div className="mt-5 flex flex-col items-start gap-3">
        <Button
          disabled={saving}
          onClick={() => {
            setSaving(true);
            setError(null);
            const selected = modelKey ? parseModelOptionKey(modelKey) : null;
            const nextName = name.trim();
            const nextTitle = title.trim();
            const nextDescription = description.trim();
            setName(nextName);
            setTitle(nextTitle);
            setDescription(nextDescription);
            void onSave({
              name: nextName,
              title: nextTitle,
              description: nextDescription,
              instructions: nextDescription,
              color,
              computerMode,
              memoryScope,
              autoSpeak,
              voiceId: voiceId || null,
              modelProvider: selected?.provider ?? null,
              modelId: selected?.modelId ?? null,
              // Only clear thinking when catalog metadata is available; otherwise
              // preserve the stored override if models.list failed or is still loading.
              ...(modelMetaReady
                ? {
                    thinkingLevel: thinkingOptions.length
                      ? ((thinkingLevel || null) as ThinkingLevel | null)
                      : null,
                  }
                : {}),
            })
              .catch((err) => setError(err instanceof Error ? err.message : t`Could not save`))
              .finally(() => setSaving(false));
          }}
        >
          <Trans>Save</Trans>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="-ms-2.5"
          disabled={exporting}
          onClick={() => void exportWorkspace()}
        >
          {exporting ? <Trans>Exporting…</Trans> : <Trans>Export</Trans>}
        </Button>
        {exportError ? (
          <p role="alert" className="text-[13px] text-destructive">
            {exportError}
          </p>
        ) : null}
        {startRequired ? (
          <Button
            variant="outline"
            size="sm"
            disabled={exporting}
            onClick={() => void exportWorkspace(true)}
          >
            {exporting ? (
              <Trans>Starting computer…</Trans>
            ) : (
              <Trans>Start computer and retry export</Trans>
            )}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          className="-ms-2.5 text-destructive hover:text-destructive"
          onClick={onClear}
        >
          <Trans>Clear conversation</Trans>
        </Button>
      </div>
    </div>
  );
}

function modelOptionKey(provider: string, modelId: string) {
  return `${provider}::${modelId}`;
}

function parseModelOptionKey(key: string) {
  const separator = key.indexOf("::");
  if (separator <= 0) return null;
  return { provider: key.slice(0, separator), modelId: key.slice(separator + 2) };
}

function catalogLabel(
  catalog: ModelCatalogEntry[],
  provider: string | null | undefined,
  modelId: string,
) {
  if (!provider) return undefined;
  return catalog.find((entry) => entry.provider === provider && entry.id === modelId)?.label;
}
