import { MessageSquarePlus, RefreshCw } from "lucide-react";
import { Component, type ReactNode } from "react";
import { recordClientError } from "../lib/diagnostics";
import "./auth-refresh.css";

type Props = { children: ReactNode; onReload?: () => void; onStartOver?: () => void };
type State = { failed: boolean; dark: boolean };

/**
 * The last thing between a mistake in the program and an empty page. Chats
 * and drafts are stored as people work, and closing the workspace writes what
 * was still waiting, so a reload picks up where they were.
 */
export class RootErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, dark: false };

  static getDerivedStateFromError(): State {
    // The workspace takes its theme with it when it closes.
    return { failed: true, dark: document.documentElement.classList.contains("theme-dark") };
  }

  componentDidCatch(error: unknown) {
    recordClientError(error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const { onReload = () => window.location.reload(), onStartOver = () => window.location.assign("/") } = this.props;
    return (
      <div className={this.state.dark ? "theme-dark" : undefined}>
        <main className="auth-screen auth-refresh auth-refresh-single">
          <section className="auth-shell" role="alert" aria-labelledby="page-failed-title">
            <div className="auth-panel">
              <div className="auth-heading">
                <h1 id="page-failed-title">Something went wrong on this page</h1>
                <p>Your chats and saved drafts are safe. Reloading the page usually fixes this.</p>
                <p>If this keeps happening, try starting a new chat or let your administrator know what you were doing.</p>
              </div>
              <div className="auth-actions">
                <button type="button" className="primary-button auth-submit-button" autoFocus onClick={onReload}>
                  <RefreshCw size={17} aria-hidden="true" /> Reload the page
                </button>
                <button type="button" className="secondary-button auth-local-button" onClick={onStartOver}>
                  <MessageSquarePlus size={17} aria-hidden="true" /> Go to a new chat
                </button>
              </div>
            </div>
          </section>
        </main>
      </div>
    );
  }
}
