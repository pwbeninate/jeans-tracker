"use client";

import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { useState } from "react";
import { api } from "@/lib/client";
import { isCancel, passkeyError, stepUp } from "@/lib/passkey-client";

/** Changes the password, or for a passkey-only account sets one, confirmed with a passkey. */
export function PasswordForm({ email, hasPassword }: { email: string; hasPassword: boolean }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const newPassword = String(f.get("newPassword"));
    setBusy(true);
    setError("");
    setDone(false);
    try {
      const proof = hasPassword ? { currentPassword: String(f.get("currentPassword")) } : { stepUp: await stepUp() };
      await api("/api/auth/password", { method: "POST", body: { ...proof, newPassword } });
      // The change ended every session including this one, so sign this browser back in.
      const res = await signIn("credentials", { email, password: newPassword, redirect: false });
      if (res?.error) {
        router.push("/login");
        return;
      }
      form.reset();
      setDone(true);
      router.refresh();
    } catch (err) {
      if (isCancel(err)) return;
      const details = (err as { details?: Record<string, string[]> }).details;
      setError(details?.newPassword?.[0] ?? passkeyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="card flex flex-col gap-3">
      <h2 className="font-medium">{hasPassword ? "Change password" : "Set a password"}</h2>
      {hasPassword ? (
        <div>
          <label className="label" htmlFor="currentPassword">Current password</label>
          <input id="currentPassword" name="currentPassword" type="password" required className="input"
            autoComplete="current-password" />
        </div>
      ) : (
        <p className="text-sm text-muted">
          This account signs in with passkeys only. A password gives you another way in.
          You&apos;ll confirm with a passkey first.
        </p>
      )}
      <div>
        <label className="label" htmlFor="newPassword">New password (8+ characters)</label>
        <input id="newPassword" name="newPassword" type="password" required minLength={8} className="input"
          autoComplete="new-password" />
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {done && <p className="text-sm text-muted">Password saved. Other devices have been signed out.</p>}
      <button className="btn btn-primary" disabled={busy}>{hasPassword ? "Change password" : "Set password"}</button>
    </form>
  );
}
