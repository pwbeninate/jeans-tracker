"use client";

import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  sendSignal,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api } from "@/lib/client";
import { isCancel, passkeyError, passkeyOptions } from "@/lib/passkey-client";

const noSubscribe = () => () => {};
/** False during server rendering, so the passkey buttons only appear once the browser can use them. */
const useWebAuthn = () => useSyncExternalStore(noSubscribe, browserSupportsWebAuthn, () => false);

const SIGN_IN_ERRORS: Record<string, string> = {
  rate_limited: "Too many attempts. Try again in a few minutes.",
  email_taken: "Email already registered",
  signup_closed: "Signups are closed",
  unknown_passkey: "That passkey is no longer registered with this account. Use another one or your password.",
};

export function AuthForm({ mode, signupOpen }: { mode: "login" | "signup"; signupOpen: boolean }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const webauthn = useWebAuthn();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function done() {
    router.push("/");
    router.refresh();
  }

  function fail(err: unknown) {
    if (!isCancel(err)) setError(passkeyError(err));
    setBusy(false);
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email"));
    const password = String(f.get("password"));
    try {
      if (mode === "signup") {
        await api("/api/auth/signup", {
          method: "POST",
          body: { email, password, name: String(f.get("name") || "") || undefined },
        });
      }
      const res = await signIn("credentials", { email, password, redirect: false });
      if (res?.code === "rate_limited") throw new Error(SIGN_IN_ERRORS.rate_limited);
      if (res?.error) throw new Error("Invalid email or password");
      done();
    } catch (err) {
      fail(err);
    }
  }

  /** Last step of a passkey ceremony: Auth.js verifies the response and starts the session. */
  async function finishPasskey(
    kind: "login" | "signup",
    response: AuthenticationResponseJSON | RegistrationResponseJSON,
    rpID?: string,
  ) {
    setBusy(true);
    setError("");
    const res = await signIn("passkey", { kind, response: JSON.stringify(response), redirect: false });
    if (res?.code === "unknown_passkey" && rpID) {
      // Ask the password manager to stop offering it. Not every browser supports this.
      sendSignal({ signalName: "unknownCredential", rpID, credentialID: response.id }).catch(() => {});
    }
    if (res?.error) throw new Error(SIGN_IN_ERRORS[res.code ?? ""] ?? "Passkey sign-in failed. Try again.");
    done();
  }

  // Offer saved passkeys in the email field's autofill menu (conditional UI).
  useEffect(() => {
    if (mode !== "login") return;
    let active = true;
    (async () => {
      let optionsJSON, response;
      try {
        if (!(await browserSupportsWebAuthnAutofill())) return;
        optionsJSON = await passkeyOptions({ purpose: "login" });
        if (!active) return;
        response = await startAuthentication({ optionsJSON, useBrowserAutofill: true });
      } catch {
        // Until a passkey is picked, failures stay quiet: an unsupported domain, or the
        // ceremony being replaced by the button's. The button reports its own errors.
        return;
      }
      try {
        await finishPasskey("login", response, optionsJSON.rpId);
      } catch (err) {
        fail(err);
      }
    })();
    return () => {
      active = false;
      WebAuthnAbortService.cancelCeremony();
    };
    // finishPasskey only uses state setters and the router.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  async function passkeySignIn() {
    setBusy(true);
    setError("");
    try {
      const optionsJSON = await passkeyOptions({ purpose: "login" });
      const response = await startAuthentication({ optionsJSON });
      await finishPasskey("login", response, optionsJSON.rpId);
    } catch (err) {
      fail(err);
    }
  }

  async function passkeySignup() {
    const form = formRef.current!;
    const emailInput = form.elements.namedItem("email") as HTMLInputElement;
    if (!emailInput.reportValidity()) return;
    const name = String(new FormData(form).get("name") || "") || undefined;
    setBusy(true);
    setError("");
    try {
      const optionsJSON = await passkeyOptions({ purpose: "signup", email: emailInput.value, name });
      const response = await startRegistration({ optionsJSON });
      await finishPasskey("signup", response);
    } catch (err) {
      fail(err);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-4">
      <h1 className="text-2xl font-semibold">
        {mode === "login" ? "Sign in" : "Create your account"}
      </h1>
      <form ref={formRef} onSubmit={onSubmit} className="card flex flex-col gap-3">
        {mode === "signup" && (
          <div>
            <label className="label" htmlFor="name">Name (optional)</label>
            <input id="name" name="name" className="input" autoComplete="name" />
          </div>
        )}
        <div>
          <label className="label" htmlFor="email">Email</label>
          {/* "webauthn" lets the browser list passkeys in this field's autofill menu. */}
          <input id="email" name="email" type="email" required className="input"
            autoComplete={mode === "login" ? "username webauthn" : "email"} />
        </div>
        <div>
          <label className="label" htmlFor="password">Password (8+ characters)</label>
          <input id="password" name="password" type="password" required minLength={8} className="input"
            autoComplete={mode === "login" ? "current-password" : "new-password"} />
        </div>
        {error && <p className="text-sm text-danger">{error}</p>}
        <button className="btn btn-primary" disabled={busy}>
          {mode === "login" ? "Sign in" : "Sign up with password"}
        </button>
        {webauthn && (
          <>
            <p className="text-center text-xs text-muted">or</p>
            <button type="button" className="btn" disabled={busy}
              onClick={mode === "login" ? passkeySignIn : passkeySignup}>
              {mode === "login" ? "Sign in with a passkey" : "Sign up with a passkey"}
            </button>
          </>
        )}
      </form>
      <p className="text-sm text-muted">
        {mode === "login" ? (
          signupOpen && <>No account? <Link className="underline" href="/signup">Sign up</Link></>
        ) : (
          <>Have an account? <Link className="underline" href="/login">Sign in</Link></>
        )}
      </p>
    </main>
  );
}
