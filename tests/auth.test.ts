/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";
import type { Id } from "../convex/_generated/dataModel";
import { requireAdmin, requireOwner, requireUser } from "../convex/lib/auth";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

function setup() {
  return convexTest(schema, modules);
}

type T = ReturnType<typeof setup>;

async function insertUser(
  t: T,
  clerkId: string,
  role: "user" | "admin" = "user",
): Promise<Id<"users">> {
  return t.run((ctx) =>
    ctx.db.insert("users", {
      clerkId,
      name: clerkId,
      role,
      trustedLender: false,
    }),
  );
}

// Asserts a ConvexError carrying the given code, so tests check *why* a call
// failed rather than just that it failed.
async function expectAuthError(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ConvexError);
  expect((error as ConvexError<{ code: string }>).data.code).toBe(code);
}

describe("requireUser", () => {
  test("rejects an unauthenticated caller", async () => {
    const t = setup();
    await expectAuthError(t.run((ctx) => requireUser(ctx)), "UNAUTHENTICATED");
  });

  test("rejects a signed-in caller with no users row", async () => {
    const t = setup();
    const asGhost = t.withIdentity({ subject: "clerk_ghost" });
    await expectAuthError(asGhost.run((ctx) => requireUser(ctx)), "USER_NOT_FOUND");
  });

  test("returns the caller's own users row", async () => {
    const t = setup();
    await insertUser(t, "clerk_other");
    const aliceId = await insertUser(t, "clerk_alice");
    const user = await t
      .withIdentity({ subject: "clerk_alice" })
      .run((ctx) => requireUser(ctx));
    expect(user._id).toBe(aliceId);
  });
});

describe("requireAdmin", () => {
  test("rejects an unauthenticated caller", async () => {
    const t = setup();
    await expectAuthError(t.run((ctx) => requireAdmin(ctx)), "UNAUTHENTICATED");
  });

  test("rejects a regular user", async () => {
    const t = setup();
    await insertUser(t, "clerk_alice", "user");
    await expectAuthError(
      t.withIdentity({ subject: "clerk_alice" }).run((ctx) => requireAdmin(ctx)),
      "FORBIDDEN",
    );
  });

  test("allows an admin", async () => {
    const t = setup();
    const adminId = await insertUser(t, "clerk_admin", "admin");
    const user = await t
      .withIdentity({ subject: "clerk_admin" })
      .run((ctx) => requireAdmin(ctx));
    expect(user._id).toBe(adminId);
  });
});

describe("requireOwner", () => {
  test("rejects an unauthenticated caller", async () => {
    const t = setup();
    const aliceId = await insertUser(t, "clerk_alice");
    await expectAuthError(
      t.run((ctx) => requireOwner(ctx, aliceId)),
      "UNAUTHENTICATED",
    );
  });

  test("rejects a user who does not own the resource", async () => {
    const t = setup();
    const aliceId = await insertUser(t, "clerk_alice");
    await insertUser(t, "clerk_bob");
    await expectAuthError(
      t.withIdentity({ subject: "clerk_bob" }).run((ctx) => requireOwner(ctx, aliceId)),
      "FORBIDDEN",
    );
  });

  test("does not let an admin act as owner", async () => {
    const t = setup();
    const aliceId = await insertUser(t, "clerk_alice");
    await insertUser(t, "clerk_admin", "admin");
    await expectAuthError(
      t.withIdentity({ subject: "clerk_admin" }).run((ctx) => requireOwner(ctx, aliceId)),
      "FORBIDDEN",
    );
  });

  test("allows the owner", async () => {
    const t = setup();
    const aliceId = await insertUser(t, "clerk_alice");
    const user = await t
      .withIdentity({ subject: "clerk_alice" })
      .run((ctx) => requireOwner(ctx, aliceId));
    expect(user._id).toBe(aliceId);
  });
});
