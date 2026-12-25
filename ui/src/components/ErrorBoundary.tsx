import { Component, type ErrorInfo, type ReactNode } from "react";
import { api } from "../api";
import { isTauriRuntime } from "../utils/runtime";

interface ErrorBoundaryProps {
  children: ReactNode;
  isRoot?: boolean;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
  copied: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    error: null,
    copied: false,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error, copied: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("StudyNexus UI error boundary caught:", error, info.componentStack);
  }

  private handleCopy = () => {
    const err = this.state.error;
    if (!err) return;
    const text = `${err.name}: ${err.message}\n${err.stack ?? ""}`.trim();
    void navigator.clipboard?.writeText(text).then(() => {
      this.setState({ copied: true });
    });
  };

  private handleOpenLogs = () => {
    if (!isTauriRuntime()) return;
    void api.openLogsFolder().catch(() => {});
  };

  private handleRecover = () => {
    if (this.props.isRoot) {
      window.location.reload();
      return;
    }
    this.setState({ error: null, copied: false });
    this.props.onReset?.();
  };

  private handleCloseWindow = () => {
    if (!isTauriRuntime()) return;
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().close())
      .catch(() => {});
  };

  render() {
    const { error, copied } = this.state;
    if (!error) return this.props.children;

    return (
      <div
        role="alert"
        className={
          this.props.isRoot
            ? "min-h-screen flex items-center justify-center p-6 bg-[var(--bg)] text-[var(--text-primary)]"
            : "p-6 my-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text-primary)]"
        }
      >
        <div className="w-full max-w-lg space-y-4">
          <div className="space-y-1">
            <p className="section-lbl text-[var(--danger)]">Unexpected interface error</p>
            <h2 className="text-sm font-semibold">Something went wrong rendering this view.</h2>
            <p className="text-sm text-[var(--text-secondary)]">
              Your study data in SQLite is safe. You can reload this view or open the logs folder
              to share details.
            </p>
          </div>

          <pre className="p-3 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] text-xs font-mono overflow-x-auto max-h-40 whitespace-pre-wrap break-words">
            {error.message || String(error)}
          </pre>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="sn-btn sn-btn-primary"
              onClick={this.handleRecover}
            >
              {this.props.isRoot ? "Reload app" : "Reload view"}
            </button>
            <button type="button" className="sn-btn" onClick={this.handleCopy}>
              {copied ? "Copied" : "Copy error"}
            </button>
            {isTauriRuntime() && (
              <button type="button" className="sn-btn" onClick={this.handleOpenLogs}>
                Open logs folder
              </button>
            )}
            {this.props.isRoot && isTauriRuntime() && (
              <button type="button" className="sn-btn" onClick={this.handleCloseWindow}>
                Close window
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
