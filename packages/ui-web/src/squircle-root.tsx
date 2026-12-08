// Mounted once at the root of the web UI (apps/web main.tsx, which Electron hosts): starts the squircle engine.
// A ref callback with cleanup (React 19) starts and stops it.
import { startSquircles } from "./squircles.js";

export function SquircleRoot() {
  return <span hidden aria-hidden ref={() => startSquircles()} />;
}
