import { setIconSounds } from "@cadre/ui-web/icon-play";

// Icon sounds are a personal preference kept on this device, like appearance.
const STORAGE_KEY = "cadre.uiSounds";

export function readUiSounds(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

/** Apply the stored preference at boot. */
export function applyUiSounds(): void {
  setIconSounds(readUiSounds());
}

export function setUiSounds(enabled: boolean): void {
  try {
    if (enabled) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, "off");
  } catch {
    // Private mode or a full quota: the choice still applies to this session.
  }
  setIconSounds(enabled);
}
