"use client";

import { startRegistration, type AuthenticationResponseJSON } from "@simplewebauthn/browser";
import { useRouter } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { api, fetcher } from "@/lib/client";
import { isCancel, passkeyError, passkeyOptions, stepUp } from "@/lib/passkey-client";

type Passkey = {
  id: string;
  name: string | null;
  deviceType: "singleDevice" | "multiDevice";
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
};

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export function Passkeys({ hasPassword }: { hasPassword: boolean }) {
  const router = useRouter();
  const { data, mutate } = useSWR<Passkey[]>("/api/auth/passkeys", fetcher);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Without a password, adding a passkey is confirmed with an existing one first. That is its
  // own click, because some browsers allow only one passkey prompt per click.
  const [confirmed, setConfirmed] = useState<AuthenticationResponseJSON | null>(null);

  function close() {
    setOpen(false);
    setConfirmed(null);
    setError("");
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      if (!isCancel(err)) setError(passkeyError(err));
    } finally {
      setBusy(false);
    }
  }

  const add = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const name = String(f.get("passkeyName") || "").trim() || undefined;
    return run(async () => {
      if (!hasPassword && !confirmed) {
        setConfirmed(await stepUp());
        return;
      }
      const proof = hasPassword ? { currentPassword: String(f.get("currentPassword")) } : { stepUp: confirmed! };
      // The confirmation's challenge is spent once the server sees it, whatever happens next.
      setConfirmed(null);
      const optionsJSON = await passkeyOptions({ purpose: "register", ...proof });
      const response = await startRegistration({ optionsJSON });
      await api("/api/auth/passkeys", { method: "POST", body: { response, name } });
      form.reset();
      close();
      mutate();
    });
  };

  const rename = (p: Passkey) => {
    const name = prompt("Name this passkey", p.name ?? "")?.trim();
    if (!name) return;
    return run(async () => {
      await api(`/api/auth/passkeys/${p.id}`, { method: "PATCH", body: { name } });
      mutate();
    });
  };

  const remove = (p: Passkey) => {
    if (!confirm(`Remove "${p.name ?? "Passkey"}"? Devices signed in with it will be signed out.`)) return;
    return run(async () => {
      await api(`/api/auth/passkeys/${p.id}`, { method: "DELETE" });
      await mutate();
      // If this browser signed in with it, the layout now redirects to /login.
      router.refresh();
    });
  };

  return (
    <section className="card flex flex-col gap-3">
      <div>
        <h2 className="font-medium">Passkeys</h2>
        <p className="text-sm text-muted">
          Sign in with your fingerprint, face, device PIN or a security key instead of a password.
        </p>
      </div>
      {data && data.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {data.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{p.name ?? "Passkey"}</p>
                <p className="text-xs text-muted">
                  {p.backedUp ? "Synced · " : ""}Added {day(p.createdAt)}
                  {p.lastUsedAt && <> · Last used {day(p.lastUsedAt)}</>}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <button className="btn" disabled={busy} onClick={() => rename(p)}>Rename</button>
                <button className="btn btn-danger" disabled={busy} onClick={() => remove(p)}>Remove</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {data?.length === 0 && <p className="text-sm text-muted">No passkeys yet.</p>}
      {open ? (
        <form onSubmit={add} className="flex flex-col gap-3">
          {hasPassword && (
            <div>
              <label className="label" htmlFor="passkeyPassword">Current password</label>
              <input id="passkeyPassword" name="currentPassword" type="password" required className="input"
                autoComplete="current-password" />
            </div>
          )}
          <div>
            <label className="label" htmlFor="passkeyName">Name (optional)</label>
            <input id="passkeyName" name="passkeyName" maxLength={60} className="input"
              placeholder="e.g. iPhone, work laptop" />
          </div>
          {!hasPassword && (
            <p className="text-sm text-muted">
              {confirmed
                ? "Confirmed. Now create the new passkey."
                : "First confirm it's you with one of your existing passkeys."}
            </p>
          )}
          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="flex gap-2">
            <button className="btn btn-primary" disabled={busy}>
              {hasPassword || confirmed ? "Create passkey" : "Confirm with a passkey"}
            </button>
            <button type="button" className="btn" onClick={close}>Cancel</button>
          </div>
        </form>
      ) : (
        <>
          {error && <p className="text-sm text-danger">{error}</p>}
          <div>
            <button className="btn btn-primary" onClick={() => setOpen(true)}>Add a passkey</button>
          </div>
        </>
      )}
    </section>
  );
}
