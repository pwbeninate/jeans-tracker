"use client";

import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { useState } from "react";
import useSWR from "swr";
import { api, fetcher } from "@/lib/client";
import { isCancel, passkeyError, SIGN_IN_ERRORS, stepUp } from "@/lib/passkey-client";

/** Changes the password, or for a passkey-only account sets one, confirmed with a passkey. */
export function PasswordForm({ email, hasPassword }: { email: string; hasPassword: boolean }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const newPassword = String(f.get("newPassword"));
    setBusy(true);
    setError("");
    setDone("");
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
      setDone("Password saved. Other devices have been signed out.");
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
    <section className="card flex flex-col gap-4">
      <form onSubmit={onSubmit} className="flex flex-col gap-3">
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
        {done && <p className="text-sm text-muted">{done}</p>}
        <button className="btn btn-primary" disabled={busy}>{hasPassword ? "Change password" : "Set password"}</button>
      </form>
      {hasPassword && (
        <RemovePassword
          onRemoved={() => {
            setError("");
            setDone(
              "Password removed. Other devices have been signed out. You can delete the old password from your password manager.",
            );
            router.refresh();
          }}
        />
      )}
    </section>
  );
}

/** Offered once the account has a passkey, and confirmed with one, so the way in that's left is known to work. */
function RemovePassword({ onRemoved }: { onRemoved: () => void }) {
  // The same key as components/passkeys.tsx, so this appears as soon as a passkey is added there.
  const { data: passkeys } = useSWR<{ id: string }[]>("/api/auth/passkeys", fetcher);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    setBusy(true);
    setError("");
    try {
      const response = await stepUp();
      const res = await signIn("passkey", {
        kind: "remove-password",
        response: JSON.stringify(response),
        redirect: false,
      });
      if (res?.error) {
        throw new Error(SIGN_IN_ERRORS[res.code ?? ""] ?? "The passkey check didn't succeed. Try again.");
      }
      onRemoved();
    } catch (err) {
      if (!isCancel(err)) setError(passkeyError(err));
    } finally {
      setBusy(false);
    }
  }

  if (!passkeys?.length) return null;
  return (
    <div className="flex flex-col gap-3 border-t border-border pt-4">
      <div>
        <h3 className="text-sm font-medium">Remove password</h3>
        <p className="text-sm text-muted">Sign in with passkeys only. You can set a password again later.</p>
      </div>
      {open ? (
        <>
          <p className="text-sm">
            {passkeys.length === 1
              ? "You have only one passkey. If you lose it, you won't be able to get back into this account. Consider adding another one first."
              : "If you lose all of your passkeys, you won't be able to get back into this account."}{" "}
            Other devices will be signed out.
          </p>
          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="flex gap-2">
            {/* Its own click, because some browsers only show a passkey prompt right after one. */}
            <button type="button" className="btn btn-danger" disabled={busy} onClick={remove}>
              Confirm with a passkey
            </button>
            <button type="button" className="btn" disabled={busy}
              onClick={() => { setOpen(false); setError(""); }}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div>
          <button type="button" className="btn btn-danger" onClick={() => setOpen(true)}>Remove password</button>
        </div>
      )}
    </div>
  );
}
