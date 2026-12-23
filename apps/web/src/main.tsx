import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { RootErrorBoundary } from "./components/RootErrorBoundary";
// Drafts loads on its first visit, but its styles stay in the main sheet at
// the place they always had (after the app's other component styles, before
// styles.css), so the cascade does not change when the page opens.
import "./components/draft-share.css";
import "./components/draft-model-menu.css";
import { initPwaInstallCapture } from "./lib/pwa";
import { applyCachedBrandBoot } from "./lib/brandTheme";
import { installDiagnosticsCapture } from "./lib/diagnostics";
import { preventIosFocusZoom } from "./lib/viewport";
import "./styles.css";
import "./workspace-refresh.css";
import "./console-workspace.css";
import "./library-console.css";
import "./data-protection.css";
import "./draft-editor.css";
import "./branding.css";
import "./support-tickets.css";
import "./artifact-canvas.css";
import "./diagram-studio.css";
import "./work-trace.css";
import "./code-editing.css";
import "./spreadsheet.css";
// Last: the shared tactile button and toggle language (see the file header).
import "./tactile-controls.css";
import "./rail-glide.css";
import "./composer-options.css";
import "./clarify-card.css";
import "./chat-speakers.css";
import "./components/account-drawer.css";
import "./components/document-viewer.css";
import "./components/session-panel.css";
import "./components/github-star-prompt.css";
// After the tactile layer: phone-width layout and touch-target adjustments.
import "./mobile.css";

/* Capture the browser's install prompt before first render — Chromium can
 * fire beforeinstallprompt before React mounts. */
initPwaInstallCapture();

/* iOS zooms the page into any small focused field; stop that before render. */
preventIosFocusZoom();

/* Keep a short in-memory trail of errors so a problem report can include
 * what the person saw (sent only when they choose to include details). */
installDiagnosticsCapture();

/* Paint the last-known tenant branding (title, favicon, theme colors) before
 * React mounts so white-labeled installs never flash the default brand. */
applyCachedBrandBoot();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </React.StrictMode>,
);
