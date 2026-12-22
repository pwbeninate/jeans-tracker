import { describe, expect, it, vi } from "vitest";

// lib/passkeys builds its queries from the schema but never reaches the database here.
vi.mock("@/db", async () => ({ ...(await import("@/db/schema")), db: {} }));
const { rpConfig } = await import("@/lib/passkeys");

describe("rpConfig", () => {
  it("defaults to localhost for development", () => {
    expect(rpConfig({})).toMatchObject({ origin: "http://localhost:3000", rpID: "localhost" });
  });
  it("ignores the Vercel production URL outside Vercel deployments", () => {
    const env = { VERCEL_PROJECT_PRODUCTION_URL: "jeans.vercel.app", VERCEL_ENV: "development" };
    expect(rpConfig(env).rpID).toBe("localhost");
  });
  it("uses the production URL on production and preview deployments", () => {
    for (const VERCEL_ENV of ["production", "preview"]) {
      const env = { VERCEL_PROJECT_PRODUCTION_URL: "jeans.vercel.app", VERCEL_ENV };
      expect(rpConfig(env)).toMatchObject({ origin: "https://jeans.vercel.app", rpID: "jeans.vercel.app" });
    }
  });
  it("prefers WEBAUTHN_ORIGIN and normalizes it to an origin", () => {
    const env = {
      WEBAUTHN_ORIGIN: "https://jeans.example.com/some/path",
      VERCEL_PROJECT_PRODUCTION_URL: "jeans.vercel.app",
      VERCEL_ENV: "production",
    };
    expect(rpConfig(env)).toMatchObject({ origin: "https://jeans.example.com", rpID: "jeans.example.com" });
  });
  it("keeps a non-default port in the origin but not in the RP ID", () => {
    expect(rpConfig({ WEBAUTHN_ORIGIN: "http://localhost:3100" })).toMatchObject({
      origin: "http://localhost:3100",
      rpID: "localhost",
    });
  });
});
