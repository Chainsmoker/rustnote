import { WorkspaceApiError } from "@workspace-app/sdk";
import { Button, IconButton } from "@workspace-app/ui";
import { Eye, EyeOff, FileText, Lock, Moon, Sun } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Navigate, useSearchParams } from "react-router";
import { useAuth } from "../../app/auth/AuthProvider";
import { useTheme } from "../../app/theme/ThemeProvider";
import "./LoginPage.css";

function safeReturnPath(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw === "/login") {
    return "/notes";
  }
  return raw;
}

// Local convenience only: Vite ignores `.env.development.local` and strips
// `import.meta.env.DEV` branches from production builds.
const DEV_INITIAL_EMAIL = import.meta.env.DEV
  ? ((import.meta.env.VITE_DEV_LOGIN_EMAIL as string | undefined) ?? "")
  : "";
const DEV_INITIAL_PASSWORD = import.meta.env.DEV
  ? ((import.meta.env.VITE_DEV_LOGIN_PASSWORD as string | undefined) ?? "")
  : "";

/**
 * Standalone split-screen authentication page rendered outside the dashboard
 * shell. Public registration is closed: only accounts provisioned by an
 * administrator from Settings can sign in.
 */
export function LoginPage() {
  const { status, login } = useAuth();
  const { resolved, setPreference } = useTheme();
  const [params] = useSearchParams();
  const [email, setEmail] = useState(DEV_INITIAL_EMAIL);
  const [password, setPassword] = useState(DEV_INITIAL_PASSWORD);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const emailId = useId();
  const passwordId = useId();
  const destination = safeReturnPath(params.get("from"));

  if (status === "authenticated") {
    return <Navigate to={destination} replace />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    try {
      await login({ email, password });
    } catch (err) {
      if (err instanceof WorkspaceApiError) {
        setError(err.message);
      } else if (err instanceof Error && err.message) {
        setError("Could not reach the Workspace API. Check that the server is running.");
      } else {
        setError("Sign in failed.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-layout">
      <div className="login-pane">
        <header className="login-pane-header">
          <div className="login-brand">
            <span className="login-mark" aria-hidden="true" />
            <span className="login-brand-name">Workspace</span>
          </div>

          <IconButton
            label={resolved === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            onClick={() => setPreference(resolved === "dark" ? "light" : "dark")}
          >
            {resolved === "dark" ? (
              <Sun className="size-4" strokeWidth={1.75} />
            ) : (
              <Moon className="size-4" strokeWidth={1.75} />
            )}
          </IconButton>
        </header>

        <main className="login-main">
          <div className="login-form-wrap">
            <div className="login-heading">
              <h1 className="login-title">Welcome back</h1>
              <p className="login-subtitle">Sign in to your account to continue.</p>
            </div>

            <form className="login-form" onSubmit={(e) => void handleSubmit(e)}>
              <div className="login-field">
                <label htmlFor={emailId} className="login-label">
                  Email
                </label>
                <input
                  id={emailId}
                  className="login-input"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  placeholder="you@example.com"
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError("");
                  }}
                />
              </div>

              <div className="login-field">
                <label htmlFor={passwordId} className="login-label">
                  Password
                </label>
                <div className="login-password-wrap">
                  <input
                    id={passwordId}
                    className="login-input login-input-secret"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    value={password}
                    placeholder="••••••••••••"
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError("");
                    }}
                  />
                  <button
                    type="button"
                    className="login-secret-toggle"
                    aria-label={showPassword ? "Hide characters" : "Show characters"}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((prev) => !prev)}
                  >
                    {showPassword ? (
                      <EyeOff className="size-4" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <Eye className="size-4" strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {error && (
                <p role="alert" className="login-error">
                  {error}
                </p>
              )}

              <Button
                type="submit"
                variant="primary"
                className="login-submit"
                disabled={submitting || status === "loading"}
              >
                {submitting || status === "loading" ? "Signing in…" : "Sign in"}
              </Button>
            </form>

            <div className="login-access-note">
              <Lock className="login-access-icon size-3.5" strokeWidth={1.8} aria-hidden="true" />
              <p>
                Private instance. Registration is closed; only accounts created by an administrator
                can sign in.
              </p>
            </div>
          </div>
        </main>

        <footer className="login-pane-footer">
          <span>Workspace</span>
          <span aria-hidden="true">·</span>
          <span>API v1</span>
        </footer>
      </div>

      <section className="login-stage" aria-label="Workspace overview">
        <div className="login-stage-inner">
          <div className="login-stage-copy">
            <p className="login-stage-lead">
              Keep technical notes, projects, and tasks in one structured workspace—synced across
              web and desktop through your own API.
            </p>
          </div>

          <div className="login-preview">
            <div className="login-preview-bar">
              <span className="login-preview-file">
                <FileText className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>notes/workspace.md</span>
              </span>
              <span className="login-preview-meta">UTF-8</span>
            </div>

            <div className="login-preview-body">
              <p className="login-preview-h">
                <span className="login-preview-sigil">#</span> Workspace
              </p>
              <ul className="login-preview-list">
                <li>
                  <span className="login-preview-sigil">-</span> Plain Markdown stored verbatim,
                  ready to export
                </li>
                <li>
                  <span className="login-preview-sigil">-</span> Centralized Rust API over{" "}
                  <code>/api/v1</code>
                </li>
                <li>
                  <span className="login-preview-sigil">-</span> Shared client across browser and
                  desktop
                </li>
              </ul>
            </div>

            <div className="login-preview-foot">
              <span>Markdown</span>
              <span aria-hidden="true">·</span>
              <span>Synced sessions</span>
              <span aria-hidden="true">·</span>
              <span>Administrator-managed access</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
