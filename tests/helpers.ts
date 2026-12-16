/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { expect } from "vitest";
import type { Id } from "../convex/_generated/dataModel";
import { addDays, toIsoDate } from "../convex/lib/dates";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

export function setup() {
  return convexTest(schema, modules);
}

export type T = ReturnType<typeof setup>;

/** Inserts a users row and returns a client acting as that user. */
export async function seedUser(
  t: T,
  clerkId: string,
  role: "user" | "admin" = "user",
): Promise<{ id: Id<"users">; as: ReturnType<T["withIdentity"]> }> {
  const id = await t.run((ctx) =>
    ctx.db.insert("users", { clerkId, name: clerkId, role, trustedLender: false }),
  );
  // The role claim mirrors the Clerk JWT template.
  return { id, as: t.withIdentity({ subject: clerkId, name: clerkId, role }) };
}

/** Asserts the call fails with a ConvexError carrying `code`. */
export async function expectError(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error, `expected ${code}, but the call succeeded`).toBeInstanceOf(ConvexError);
  expect((error as ConvexError<{ code: string }>).data.code).toBe(code);
}

export const today = toIsoDate(Date.now());
export const inDays = (n: number) => addDays(today, n);

export const sampleTool = {
  name: "Cordless drill",
  category: "power_tools",
  condition: "good",
  description: "18V, two batteries.",
} as const;
