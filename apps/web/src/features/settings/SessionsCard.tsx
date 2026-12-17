import { WorkspaceApiError, type SessionListEntryDto } from "@workspace-app/sdk";
import { Badge, Button } from "@workspace-app/ui";
import { MonitorSmartphone } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { useAuth } from "../../app/auth/AuthProvider";

const sessionTimeFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
});

function formatSessionTime(iso: string): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : sessionTimeFormatter.format(parsed);
}

type Loaded =
  | { version: number; sessions: SessionListEntryDto[]; error: null }
  | { version: number; sessions: null; error: string };

/**
 * Devices signed in to this account. Each other session can be signed out; the current
 * one is marked. `version` changes whenever another card (password change) alters sessions.
 */
export function SessionsCard({ version }: { version: number }) {
  const { api } = useAuth();
  const titleId = useId();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [reloads, setReloads] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const requestKey = version * 1000 + reloads;

  useEffect(() => {
    let cancelled = false;
    api
      .listSessions()
      .then((result) => {
        if (!cancelled) setLoaded({ version: requestKey, sessions: result.sessions, error: null });
      })
      .catch((failure: unknown) => {
        if (cancelled) return;
        setLoaded({
          version: requestKey,
          sessions: null,
          error: failure instanceof Error ? failure.message : "Could not load sessions.",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [api, requestKey]);

  const signOut = useCallback(
    async (entry: SessionListEntryDto) => {
      setBusyId(entry.id);
      setActionError("");
      try {
        await api.revokeSession(entry.id);
        setAnnouncement(`Signed out ${entry.device_name}.`);
      } catch (failure) {
        // 404 means it already ended (expired or signed out elsewhere): refresh the list.
        if (!(failure instanceof WorkspaceApiError && failure.status === 404)) {
          setActionError(
            failure instanceof Error ? failure.message : "Could not sign that device out.",
          );
        }
      } finally {
        setBusyId(null);
        setReloads((count) => count + 1);
      }
    },
    [api],
  );

  return (
    <div className="settings-card">
      <header className="settings-card-header">
        <div>
          <h3 id={titleId}>Signed-in devices</h3>
          <p>
            Browsers and apps signed in to your account. Sign out any you do not recognize, then
            change your password.
          </p>
        </div>
      </header>
      {loaded === null && (
        <p role="status" className="text-[13px] text-muted">
          Loading sessions…
        </p>
      )}
      {loaded?.error && (
        <p role="alert" className="text-danger">
          {loaded.error}
        </p>
      )}
      {actionError && (
        <p role="alert" className="text-danger">
          {actionError}
        </p>
      )}
      {loaded?.sessions && (
        <ul aria-labelledby={titleId} className="settings-session-list">
          {loaded.sessions.map((entry) => (
            <li key={entry.id} className="settings-session-row">
              <MonitorSmartphone size={16} aria-hidden className="text-muted" />
              <div className="settings-session-main">
                <p className="settings-session-name">
                  {entry.device_name}
                  {entry.current && <Badge tone="accent">This device</Badge>}
                </p>
                <p className="settings-session-meta">
                  Signed in {formatSessionTime(entry.created_at)} · expires{" "}
                  {formatSessionTime(entry.expires_at)}
                </p>
              </div>
              {!entry.current && (
                <Button
                  variant="secondary"
                  disabled={busyId !== null}
                  aria-label={`Sign out ${entry.device_name}`}
                  onClick={() => void signOut(entry)}
                >
                  Sign out
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
