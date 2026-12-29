import {
  startAuthentication,
  WebAuthnError,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { api } from "@/lib/client";

type OptionsRequest =
  | { purpose: "login" }
  | { purpose: "step-up" }
  | { purpose: "signup"; email: string; name?: string }
  | { purpose: "register"; currentPassword?: string; stepUp?: AuthenticationResponseJSON };

export function passkeyOptions(body: { purpose: "login" | "step-up" }): Promise<PublicKeyCredentialRequestOptionsJSON>;
export function passkeyOptions(body: { purpose: "signup" | "register" } & OptionsRequest): Promise<PublicKeyCredentialCreationOptionsJSON>;
export function passkeyOptions(body: OptionsRequest) {
  return api("/api/auth/passkeys/options", { method: "POST", body });
}

/** Re-confirms the signed-in user with one of their passkeys; send the result as `stepUp`. */
export async function stepUp() {
  return startAuthentication({ optionsJSON: await passkeyOptions({ purpose: "step-up" }) });
}

/** The person dismissed the browser's prompt, or a newer ceremony replaced this one. */
export const isCancel = (e: unknown) =>
  e instanceof Error && (e.name === "NotAllowedError" || e.name === "AbortError");

/** Messages for the error codes the Auth.js providers in lib/auth.ts return. */
export const SIGN_IN_ERRORS: Record<string, string> = {
  rate_limited: "Too many attempts. Try again in a few minutes.",
  email_taken: "Email already registered",
  signup_closed: "Signups are closed",
  unknown_passkey: "That passkey is no longer registered with this account. Use another one or your password.",
};

export function passkeyError(e: unknown) {
  if (e instanceof WebAuthnError) {
    if (e.code === "ERROR_INVALID_DOMAIN" || e.code === "ERROR_INVALID_RP_ID") {
      return "Passkeys aren't available on this domain.";
    }
    if (e.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") {
      return "This device already has a passkey for this account.";
    }
  }
  return e instanceof Error ? e.message : "Something went wrong";
}
