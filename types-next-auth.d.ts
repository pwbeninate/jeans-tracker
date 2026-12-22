import "next-auth";
import "next-auth/jwt";

declare module "next-auth" {
  interface Session {
    user: { id: string; email: string; name?: string | null };
  }
  interface User {
    /** Set when the user signed in with a passkey. */
    passkeyId?: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    /** Password fingerprint from lib/auth.ts. */
    pwf?: string;
    /** Passkey the session was signed in with; the session ends if it is deleted. */
    pk?: string;
  }
}
