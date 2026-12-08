import * as SecureStore from "expo-secure-store";

/** This device's Expo token, kept so signing out removes only this device on the server. */
const PUSH_TOKEN_KEY = "cadre.push-token";
/** When on, the server sends this device only "New activity", never message text. */
const PUSH_HIDE_CONTENT_KEY = "cadre.push-hide-content";

export async function loadPushHideContent(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(PUSH_HIDE_CONTENT_KEY)) === "1";
  } catch {
    return false;
  }
}

export async function savePushHideContent(on: boolean): Promise<void> {
  if (on) await SecureStore.setItemAsync(PUSH_HIDE_CONTENT_KEY, "1");
  else await SecureStore.deleteItemAsync(PUSH_HIDE_CONTENT_KEY);
}

export async function loadRegisteredPushToken(): Promise<string | undefined> {
  try {
    return (await SecureStore.getItemAsync(PUSH_TOKEN_KEY)) || undefined;
  } catch {
    return undefined;
  }
}

export async function saveRegisteredPushToken(token: string | null): Promise<void> {
  try {
    if (token) await SecureStore.setItemAsync(PUSH_TOKEN_KEY, token);
    else await SecureStore.deleteItemAsync(PUSH_TOKEN_KEY);
  } catch {
    // Without the stored token, sign-out falls back to removing every device of the account.
  }
}
