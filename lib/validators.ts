import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const optText = z.string().trim().max(2000).nullish();
const dim = z.number().min(0).max(100).nullish();

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(200),
});

// bcrypt only reads the first 72 bytes, so anything longer would be silently cut.
const newPassword = z
  .string()
  .min(8)
  .refine((p) => new TextEncoder().encode(p).length <= 72, "Use at most 72 bytes");

const b64url = (max: number) =>
  z.string().min(1).max(max).regex(/^[A-Za-z0-9_-]+$/, "Expected base64url");

/** A WebAuthn credential response as JSON. Only its shape and size are checked here; SimpleWebAuthn verifies the contents. */
export const webauthnResponseSchema = z
  .looseObject({
    id: b64url(1400),
    rawId: b64url(1400),
    type: z.literal("public-key"),
    response: z.looseObject({ clientDataJSON: b64url(8192) }),
  })
  .refine((v) => JSON.stringify(v).length <= 64 * 1024, "Response is too large");
export type WebAuthnResponse = z.infer<typeof webauthnResponseSchema>;

/**
 * Proof that the signed-in person owns the account, for sensitive changes:
 * the current password, or a passkey assertion (`stepUp`). The route decides which it needs.
 */
const proof = {
  currentPassword: z.string().min(1).max(200).optional(),
  stepUp: webauthnResponseSchema.optional(),
};

export const passwordChangeSchema = z.object({ ...proof, newPassword });

export const signupSchema = credentialsSchema.extend({
  password: newPassword,
  name: z.string().trim().max(100).optional(),
});

export const passkeyOptionsSchema = z.discriminatedUnion("purpose", [
  z.object({ purpose: z.literal("login") }),
  signupSchema.pick({ email: true, name: true }).extend({ purpose: z.literal("signup") }),
  z.object({ purpose: z.literal("register"), ...proof }),
  z.object({ purpose: z.literal("step-up") }),
]);

/** What the "passkey" Auth.js provider receives: the browser's response, JSON-encoded in a form field. */
export const passkeySignInSchema = z.object({
  kind: z.enum(["login", "signup", "remove-password"]),
  response: z
    .string()
    .max(64 * 1024)
    .transform((s, ctx) => {
      try {
        return JSON.parse(s) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "Invalid JSON" });
        return z.NEVER;
      }
    })
    .pipe(webauthnResponseSchema),
});

const passkeyName = z.string().trim().min(1).max(60);
export const passkeyCreateSchema = z.object({
  response: webauthnResponseSchema,
  name: passkeyName.optional(),
});
export const passkeyPatchSchema = z.object({ name: passkeyName });

/**
 * PATCH schemas are built from the default-free fields: a default on a partial
 * schema would fill in every omitted field and overwrite what is stored.
 */
const patchOf = <T extends z.ZodObject>(fields: T) =>
  fields.partial().refine((v) => Object.keys(v).length > 0, "No fields to update");

const jeanFields = z.object({
  brand: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(100),
  fit: optText,
  color: optText,
  tagSize: z.string().trim().min(1).max(20),
  purchasePrice: z.number().min(0).max(100000).nullish(),
  purchaseDate: isoDate.nullish(),
  purchasedUsed: z.boolean(),
  initialWashCount: z.number().int().min(0),
  initialWearCount: z.number().int().min(0),
  status: z.enum(["active", "retired", "sold"]),
  retiredDate: isoDate.nullish(),
  notes: optText,
});
export const jeanSchema = jeanFields.extend({
  purchasedUsed: jeanFields.shape.purchasedUsed.default(false),
  initialWashCount: jeanFields.shape.initialWashCount.default(0),
  initialWearCount: jeanFields.shape.initialWearCount.default(0),
  status: jeanFields.shape.status.default("active"),
});
export const jeanPatchSchema = patchOf(jeanFields);

const measurementFields = z.object({
  measuredOn: isoDate,
  isOriginal: z.boolean(),
  waist: dim,
  rise: dim,
  inseam: dim,
  thigh: dim,
  knee: dim,
  legOpening: dim,
  hip: dim,
  notes: optText,
});
export const measurementSchema = measurementFields.extend({
  isOriginal: measurementFields.shape.isOriginal.default(false),
});
export const measurementPatchSchema = patchOf(measurementFields);

export const washSchema = z.object({
  washedOn: isoDate,
  method: z.string().trim().max(100).nullish(),
  notes: optText,
});
export const washPatchSchema = patchOf(washSchema);

export const wearSchema = z.object({
  wornOn: isoDate,
  notes: optText,
});
export const wearPatchSchema = patchOf(wearSchema);

const px = z.number().int().min(1).max(20000).nullish();
export const photoSchema = z.object({
  url: z.string().url().max(1000),
  pathname: z.string().min(1).max(500),
  takenOn: isoDate,
  caption: optText,
  width: px,
  height: px,
});
export const photoPatchSchema = z.object({
  takenOn: isoDate.optional(),
  caption: optText,
  isCover: z.literal(true).optional(),
});

export const DIMENSIONS = [
  "waist",
  "rise",
  "inseam",
  "thigh",
  "knee",
  "legOpening",
  "hip",
] as const;
export type Dimension = (typeof DIMENSIONS)[number];
