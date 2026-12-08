import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, rename, unlink } from "node:fs/promises";
import path from "node:path";
import type {
  AdapterContext,
  NotificationMessage,
  NotificationProvider,
  NotificationThread,
} from "@cadre/adapter-kit";
import { getLogger } from "@cadre/logging";
import { combineSignals } from "./connector-safety.js";
import { readBodyCapped, withAbort } from "./web-ssrf.js";

const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_PUSH_TIMEOUT_MS = 15_000;
export const MAX_EXPO_PUSH_RESPONSE_BYTES = 64 * 1024;
/** A user rarely has more phones than this; the oldest registration drops first. */
export const MAX_PUSH_DEVICES = 10;
/** The only text a device that hides content ever receives. */
export const HIDDEN_PUSH_BODY = "New activity";

/** One signed-in device. `hideContent` keeps message text off its lock screen. */
export type PushDevice = { token: string; hideContent: boolean };

export function pushTokenPath(dataDir: string, userId: string) {
  return path.join(dataDir, "push-tokens", `${userId}.txt`);
}

/** Reads the stored devices. Older servers stored one bare token, which still reads as a device. */
export function parsePushDevices(raw: string): PushDevice[] {
  const text = raw.trim();
  if (!text) return [];
  if (!text.startsWith("[")) return [{ token: text, hideContent: false }];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const devices = new Map<string, PushDevice>();
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const { token, hideContent } = entry as { token?: unknown; hideContent?: unknown };
    if (typeof token !== "string" || token.length < 8 || token.length > 512) continue;
    devices.delete(token);
    devices.set(token, { token, hideContent: hideContent === true });
  }
  return [...devices.values()].slice(-MAX_PUSH_DEVICES);
}

export async function loadPushDevices(dataDir: string, userId: string): Promise<PushDevice[]> {
  try {
    return parsePushDevices((await readTokenFile(pushTokenPath(dataDir, userId))) ?? "");
  } catch {
    return [];
  }
}

/** Adds or refreshes one device without touching the user's other devices. */
export async function savePushDevice(
  dataDir: string,
  userId: string,
  device: PushDevice,
): Promise<void> {
  const file = pushTokenPath(dataDir, userId);
  const token = device.token.trim();
  await withFileLock(file, async () => {
    const current = parsePushDevices((await readTokenFile(file)) ?? "");
    const next = [
      ...current.filter((existing) => existing.token !== token),
      { token, hideContent: device.hideContent },
    ].slice(-MAX_PUSH_DEVICES);
    await writeTokenFile(file, next);
  });
}

/** Removes one device, or every device of the user when no token is given. */
export async function deletePushDevice(
  dataDir: string,
  userId: string,
  token?: string,
): Promise<void> {
  const file = pushTokenPath(dataDir, userId);
  await withFileLock(file, async () => {
    const remaining = token
      ? parsePushDevices((await readTokenFile(file)) ?? "").filter(
          (device) => device.token !== token.trim(),
        )
      : [];
    if (remaining.length > 0) {
      await writeTokenFile(file, remaining);
      return;
    }
    await unlink(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  });
}

async function readTokenFile(file: string): Promise<string | undefined> {
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(file, constants.O_RDONLY | O_NOFOLLOW);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}

/** Writes beside the file and renames over it, so a concurrent reader never sees half a list. */
async function writeTokenFile(file: string, devices: PushDevice[]): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  const handle = await open(
    temp,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | O_NOFOLLOW,
    0o600,
  );
  try {
    await handle.chmod(0o600);
    await handle.writeFile(JSON.stringify(devices), "utf8");
  } finally {
    await handle.close();
  }
  await rename(temp, file).catch(async (error: unknown) => {
    await unlink(temp).catch(() => undefined);
    throw error;
  });
}

const fileLocks = new Map<string, Promise<void>>();

/** Serializes read-modify-write of one user's device list inside this process. */
async function withFileLock(file: string, work: () => Promise<void>): Promise<void> {
  const previous = fileLocks.get(file) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(work);
  const settled = current.catch(() => undefined);
  fileLocks.set(file, settled);
  try {
    await current;
  } finally {
    if (fileLocks.get(file) === settled) fileLocks.delete(file);
  }
}

export type ExpoPushTicket = {
  status?: string;
  message?: string;
  details?: { error?: string };
};

export function expoPushTickets(body: unknown): ExpoPushTicket[] {
  if (!body || typeof body !== "object") return [];
  const data = (body as { data?: unknown }).data;
  if (Array.isArray(data)) {
    return data.filter((item): item is ExpoPushTicket => Boolean(item) && typeof item === "object");
  }
  if (data && typeof data === "object") return [data as ExpoPushTicket];
  return [];
}

export function expoPushErrorMessage(body: unknown, status: number): string | undefined {
  if (body && typeof body === "object" && "errors" in body) {
    const errors = (body as { errors?: Array<{ message?: string }> }).errors;
    if (Array.isArray(errors) && errors.length > 0) {
      return errors.map((error) => error.message ?? "expo push error").join("; ");
    }
  }
  const failed = expoPushTickets(body).filter((ticket) => ticket.status === "error");
  if (failed.length > 0) {
    return failed
      .map((ticket) => ticket.message ?? ticket.details?.error ?? "expo push ticket error")
      .join("; ");
  }
  if (status < 200 || status >= 300) return `expo push failed (${status})`;
  return undefined;
}

type ExpoPushMessage = Record<string, unknown> & { to: string };

/** What one device receives for a message: the full text, or only that something happened. */
export function expoPushMessage(device: PushDevice, message: NotificationMessage): ExpoPushMessage {
  const data = { kind: message.kind, botId: message.botId, threadId: message.threadId };
  const shared = { to: device.token, collapseId: message.threadId, tag: message.threadId, data };
  if (device.hideContent) return { ...shared, body: HIDDEN_PUSH_BODY };
  return { ...shared, title: message.title, body: message.body };
}

/** A silent push that tells a device to clear a thread's notifications. It carries no text. */
export function expoDismissMessage(
  device: PushDevice,
  thread: NotificationThread,
): ExpoPushMessage {
  return {
    to: device.token,
    data: {
      kind: "dismiss",
      threadId: thread.threadId,
      ...(thread.botId ? { botId: thread.botId } : {}),
    },
    _contentAvailable: true,
    priority: "normal",
  };
}

export class ExpoPushProvider implements NotificationProvider {
  constructor(private readonly dataDir: string) {}

  describe() {
    return {
      id: "expo-push",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { push: true, email: false },
    };
  }

  async send(message: NotificationMessage, context: AdapterContext): Promise<void> {
    const devices = await loadPushDevices(this.dataDir, context.userId);
    await this.post(
      devices.map((device) => expoPushMessage(device, message)),
      context,
    );
  }

  async dismiss(thread: NotificationThread, context: AdapterContext): Promise<void> {
    const devices = await loadPushDevices(this.dataDir, context.userId);
    await this.post(
      devices.map((device) => expoDismissMessage(device, thread)),
      context,
    );
  }

  private async post(messages: ExpoPushMessage[], context: AdapterContext): Promise<void> {
    if (messages.length === 0) return;
    const signal = combineSignals(context.signal, AbortSignal.timeout(EXPO_PUSH_TIMEOUT_MS));
    let response: Response;
    try {
      response = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(messages.length === 1 ? messages[0] : messages),
        signal,
      });
    } catch (error) {
      getLogger().error("expo push request failed", error);
      throw error;
    }
    const body = await readExpoPushBody(response, signal);
    if (response.ok && body === undefined) {
      throw new Error("Expo push returned an invalid response.");
    }
    const failure = expoPushErrorMessage(body, response.status);
    if (!failure) return;
    getLogger().error(failure);
    throw new Error(failure);
  }
}

async function readExpoPushBody(response: Response, signal: AbortSignal): Promise<unknown> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_EXPO_PUSH_RESPONSE_BYTES) {
    const cancel = response.body?.cancel() ?? Promise.resolve();
    await withAbort(
      cancel.catch(() => undefined),
      signal,
    ).catch(() => undefined);
    throw new Error("Expo push response is too large.");
  }
  try {
    const bytes = await readBodyCapped(response, MAX_EXPO_PUSH_RESPONSE_BYTES, signal);
    if (bytes.byteLength === 0) return undefined;
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch (error) {
    if (error instanceof Error && error.message === "Response is too large") {
      throw new Error("Expo push response is too large.");
    }
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}
