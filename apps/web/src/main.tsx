import { StrictMode, useEffect, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { I18nBootstrap } from "./components/I18nBootstrap";
import { applyUiDirection } from "./lib/apply-ui-direction";
import { markAfterPaint, markOnce } from "./lib/performance";
import { installPreloadRecovery } from "./lib/preload-recovery";
import { captureTaskDraft } from "./lib/task-draft";
import { applyUiAppearance, watchSystemAppearance } from "./lib/ui-appearance";
import { resolveUiLocale } from "./lib/ui-locale";
import { applyUiSounds } from "./lib/ui-sounds";
import "./styles.css";
import { SquircleRoot } from "@cadre/ui-web";

captureTaskDraft(window.location.pathname, window.location.search);

markOnce("rk:renderer:module-evaluated");
installPreloadRecovery();
applyUiDirection(resolveUiLocale());
applyUiAppearance();
applyUiSounds();

function PerformanceProbe() {
  useLayoutEffect(() => {
    document.getElementById("startup-status")?.remove();
    markOnce("rk:renderer:first-react-commit");
    markAfterPaint("rk:renderer:first-react-painted");
  }, []);
  return null;
}

function AppearanceSync() {
  useEffect(() => watchSystemAppearance(), []);
  return null;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SquircleRoot />
    <AppErrorBoundary>
      <PerformanceProbe />
      <AppearanceSync />
      <I18nBootstrap>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </I18nBootstrap>
    </AppErrorBoundary>
  </StrictMode>,
);
