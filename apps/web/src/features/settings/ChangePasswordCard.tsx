import { WorkspaceApiError } from "@workspace-app/sdk";
import { Button } from "@workspace-app/ui";
import { KeyRound } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { useAuth } from "../../app/auth/AuthProvider";

export const MIN_PASSWORD_CHARS = 12;
export const MAX_PASSWORD_CHARS = 128;

/** Client-side feedback only; the Worker validates the same rules authoritatively. */
export function validatePasswordChange(
  current: string,
  next: string,
  confirm: string,
): string | null {
  if (!current) return "Enter your current password.";
  const length = [...next].length;
  if (length < MIN_PASSWORD_CHARS)
    return `The new password must be at least ${MIN_PASSWORD_CHARS} characters.`;
  if (length > MAX_PASSWORD_CHARS)
    return `The new password must be at most ${MAX_PASSWORD_CHARS} characters.`;
  if (next === current) return "The new password must differ from the current password.";
  if (next !== confirm) return "The new passwords do not match.";
  return null;
}

function describeFailure(error: unknown): string {
  if (error instanceof WorkspaceApiError) {
    if (error.status === 403 && error.payload.kind === "forbidden") {
      return error.payload.message.includes("current password")
        ? "The current password is incorrect."
        : error.payload.message;
    }
    if (error.status === 401) return "Your session expired. Sign in again.";
    return error.message;
  }
  return "Could not change the password. Check your connection and try again.";
}

export function ChangePasswordCard({ onChanged }: { onChanged?: () => void }) {
  const { api } = useAuth();
  const titleId = useId();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSuccess("");
    const problem = validatePasswordChange(current, next, confirm);
    if (problem) {
      setError(problem);
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const { revoked_sessions } = await api.changePassword({
        current_password: current,
        new_password: next,
      });
      onChanged?.();
      setCurrent("");
      setNext("");
      setConfirm("");
      setSuccess(
        revoked_sessions > 0
          ? `Password updated. ${revoked_sessions} other ${revoked_sessions === 1 ? "session was" : "sessions were"} signed out.`
          : "Password updated.",
      );
    } catch (failure) {
      setError(describeFailure(failure));
    } finally {
      setSubmitting(false);
    }
  }

  const edit = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    setError("");
    setSuccess("");
  };

  return (
    <div className="settings-card">
      <header className="settings-card-header">
        <div>
          <h3 id={titleId}>Change password</h3>
          <p>
            Confirm your current password. Other signed-in devices are signed out; this one stays
            signed in. API keys are not affected.
          </p>
        </div>
      </header>
      <form
        className="settings-password-form"
        aria-labelledby={titleId}
        noValidate
        onSubmit={(event) => void handleSubmit(event)}
      >
        <label className="settings-profile-field">
          Current password
          <input
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(event) => edit(setCurrent)(event.target.value)}
          />
        </label>
        <label className="settings-profile-field">
          New password
          <input
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_CHARS}
            maxLength={MAX_PASSWORD_CHARS}
            placeholder={`At least ${MIN_PASSWORD_CHARS} characters`}
            value={next}
            onChange={(event) => edit(setNext)(event.target.value)}
          />
        </label>
        <label className="settings-profile-field">
          Confirm new password
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => edit(setConfirm)(event.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        {success && <p role="status">{success}</p>}
        <div>
          <Button type="submit" variant="primary" disabled={submitting}>
            <KeyRound size={15} aria-hidden /> {submitting ? "Updating…" : "Update password"}
          </Button>
        </div>
      </form>
    </div>
  );
}
