import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  /** Null for an account that signs in with passkeys only. */
  passwordHash: text("password_hash"),
  name: text("name"),
  ...timestamps,
});

/** WebAuthn credentials. Binary values are stored base64url-encoded. */
export const passkeys = pgTable(
  "passkeys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialId: text("credential_id").notNull().unique(),
    publicKey: text("public_key").notNull(),
    // The signature counter is an unsigned 32-bit value, which overflows integer.
    counter: bigint("counter", { mode: "number" }).notNull().default(0),
    transports: text("transports").array(),
    deviceType: text("device_type", { enum: ["singleDevice", "multiDevice"] }).notNull(),
    backedUp: boolean("backed_up").notNull(),
    name: text("name"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("passkeys_user_idx").on(t.userId)],
);

/**
 * Single-use WebAuthn challenges (lib/passkeys.ts). userId has no foreign key:
 * for a signup it is the id the new user will be given once the passkey verifies.
 */
export const webauthnChallenges = pgTable("webauthn_challenges", {
  challenge: text("challenge").primaryKey(),
  purpose: text("purpose", { enum: ["login", "signup", "register", "step-up"] }).notNull(),
  userId: uuid("user_id"),
  email: text("email"),
  name: text("name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const jeans = pgTable(
  "jeans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    brand: text("brand").notNull(),
    name: text("name").notNull(),
    fit: text("fit"),
    color: text("color"),
    tagSize: text("tag_size").notNull(),
    purchasePrice: numeric("purchase_price", { precision: 10, scale: 2 }),
    purchaseDate: date("purchase_date", { mode: "string" }),
    purchasedUsed: boolean("purchased_used").notNull().default(false),
    initialWashCount: integer("initial_wash_count").notNull().default(0),
    initialWearCount: integer("initial_wear_count").notNull().default(0),
    status: text("status", { enum: ["active", "retired", "sold"] })
      .notNull()
      .default("active"),
    retiredDate: date("retired_date", { mode: "string" }),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [index("jeans_user_idx").on(t.userId)],
);

const dim = (name: string) => numeric(name, { precision: 5, scale: 2 });

export const measurements = pgTable(
  "measurements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jeanId: uuid("jean_id")
      .notNull()
      .references(() => jeans.id, { onDelete: "cascade" }),
    measuredOn: date("measured_on", { mode: "string" }).notNull(),
    isOriginal: boolean("is_original").notNull().default(false),
    waist: dim("waist"),
    rise: dim("rise"),
    inseam: dim("inseam"),
    thigh: dim("thigh"),
    knee: dim("knee"),
    legOpening: dim("leg_opening"),
    hip: dim("hip"),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [
    index("measurements_jean_idx").on(t.jeanId),
    uniqueIndex("measurements_one_original")
      .on(t.jeanId)
      .where(sql`${t.isOriginal}`),
  ],
);

export const washLogs = pgTable(
  "wash_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jeanId: uuid("jean_id")
      .notNull()
      .references(() => jeans.id, { onDelete: "cascade" }),
    washedOn: date("washed_on", { mode: "string" }).notNull(),
    method: text("method"),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [index("wash_logs_jean_idx").on(t.jeanId)],
);

export const wearLogs = pgTable(
  "wear_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jeanId: uuid("jean_id")
      .notNull()
      .references(() => jeans.id, { onDelete: "cascade" }),
    wornOn: date("worn_on", { mode: "string" }).notNull(),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [index("wear_logs_jean_idx").on(t.jeanId)],
);

export const photos = pgTable(
  "photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jeanId: uuid("jean_id")
      .notNull()
      .references(() => jeans.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    pathname: text("pathname").notNull(),
    takenOn: date("taken_on", { mode: "string" }).notNull(),
    caption: text("caption"),
    isCover: boolean("is_cover").notNull().default(false),
    width: integer("width"),
    height: integer("height"),
    ...timestamps,
  },
  (t) => [
    index("photos_jean_idx").on(t.jeanId),
    uniqueIndex("photos_one_cover")
      .on(t.jeanId)
      .where(sql`${t.isCover}`),
  ],
);

/** Fixed-window counters for lib/rate-limit.ts. */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(1),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull().defaultNow(),
});
