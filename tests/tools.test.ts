import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import { expectError, inDays, sampleTool, seedUser, setup, today } from "./helpers";

describe("tools.create", () => {
  test("requires sign-in", async () => {
    const t = setup();
    await expectError(t.mutation(api.tools.create, sampleTool), "UNAUTHENTICATED");
  });

  test("sets the caller as owner and trims text", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    const id = await alice.as.mutation(api.tools.create, { ...sampleTool, name: "  Drill  " });
    const tool = await t.run((ctx) => ctx.db.get("tools", id));
    expect(tool?.ownerId).toBe(alice.id);
    expect(tool?.name).toBe("Drill");
  });

  test("enforces length limits", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    await expectError(alice.as.mutation(api.tools.create, { ...sampleTool, name: " " }), "INVALID_INPUT");
    await expectError(
      alice.as.mutation(api.tools.create, { ...sampleTool, description: "x".repeat(501) }),
      "INVALID_INPUT",
    );
  });
});

describe("tools.update / tools.remove ownership", () => {
  test("a non-owner can't edit or delete a tool", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    const bob = await seedUser(t, "clerk_bob");
    const toolId = await alice.as.mutation(api.tools.create, sampleTool);

    await expectError(bob.as.mutation(api.tools.update, { toolId, name: "Mine now" }), "FORBIDDEN");
    await expectError(bob.as.mutation(api.tools.remove, { toolId }), "FORBIDDEN");
    expect((await t.run((ctx) => ctx.db.get("tools", toolId)))?.name).toBe(sampleTool.name);
  });

  test("an admin can't use the owner-only update path", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    const admin = await seedUser(t, "clerk_admin", "admin");
    const toolId = await alice.as.mutation(api.tools.create, sampleTool);
    await expectError(admin.as.mutation(api.tools.update, { toolId, name: "Edited" }), "FORBIDDEN");
  });

  test("the owner can edit and delete", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    const toolId = await alice.as.mutation(api.tools.create, sampleTool);
    await alice.as.mutation(api.tools.update, { toolId, condition: "fair" });
    expect((await t.run((ctx) => ctx.db.get("tools", toolId)))?.condition).toBe("fair");
    await alice.as.mutation(api.tools.remove, { toolId });
    expect(await t.run((ctx) => ctx.db.get("tools", toolId))).toBeNull();
  });

  test("the owner can't delete a tool with an approved loan", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    const bob = await seedUser(t, "clerk_bob");
    const toolId = await alice.as.mutation(api.tools.create, sampleTool);
    const loanId = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    await alice.as.mutation(api.loans.approve, { loanId });
    await expectError(alice.as.mutation(api.tools.remove, { toolId }), "CONFLICT");
  });

  test("deleting cancels pending requests on the tool", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    const bob = await seedUser(t, "clerk_bob");
    const toolId = await alice.as.mutation(api.tools.create, sampleTool);
    const loanId = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    await alice.as.mutation(api.tools.remove, { toolId });
    expect((await t.run((ctx) => ctx.db.get("loans", loanId)))?.status).toBe("cancelled");
    const [row] = await bob.as.query(api.loans.listMyRequests, {});
    expect(row.toolName).toBe("Removed listing");
  });
});

describe("tools.listPublic", () => {
  test("works signed out and leaks no owner or detail fields", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    await alice.as.mutation(api.tools.create, sampleTool);
    const list = await t.query(api.tools.listPublic, { today });
    expect(list).toEqual([{ name: sampleTool.name, category: sampleTool.category, available: true }]);
    expect(JSON.stringify(list)).not.toContain(alice.id);
  });

  test("shows a tool as unavailable once an approved loan has started", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    const bob = await seedUser(t, "clerk_bob");
    const toolId = await alice.as.mutation(api.tools.create, sampleTool);
    const loanId = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(2), endDate: inDays(4) });
    await alice.as.mutation(api.loans.approve, { loanId });

    expect((await t.query(api.tools.listPublic, { today }))[0].available).toBe(true);
    expect((await t.query(api.tools.listPublic, { today: inDays(3) }))[0].available).toBe(false);
    // Overdue and not returned: still out.
    expect((await t.query(api.tools.listPublic, { today: inDays(10) }))[0].available).toBe(false);

    await alice.as.mutation(api.loans.markReturned, { loanId });
    expect((await t.query(api.tools.listPublic, { today: inDays(3) }))[0].available).toBe(true);
  });

  test("rejects a malformed today argument", async () => {
    const t = setup();
    await expectError(t.query(api.tools.listPublic, { today: "yesterday" }), "INVALID_INPUT");
  });
});

describe("tools.listAll / listMine", () => {
  test("listAll requires sign-in", async () => {
    const t = setup();
    await expectError(t.query(api.tools.listAll, { today }), "UNAUTHENTICATED");
  });

  test("listAll filters by category and marks the caller's own tools", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    const bob = await seedUser(t, "clerk_bob");
    await alice.as.mutation(api.tools.create, sampleTool);
    await bob.as.mutation(api.tools.create, { ...sampleTool, name: "Rake", category: "garden" });

    const garden = await alice.as.query(api.tools.listAll, { today, category: "garden" });
    expect(garden.map((x) => x.name)).toEqual(["Rake"]);
    expect(garden[0].isMine).toBe(false);
    const all = await alice.as.query(api.tools.listAll, { today });
    expect(all.find((x) => x.name === sampleTool.name)?.isMine).toBe(true);
    expect(Object.keys(all[0])).not.toContain("ownerId");
  });

  test("listMine returns only the caller's tools", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    const bob = await seedUser(t, "clerk_bob");
    await alice.as.mutation(api.tools.create, sampleTool);
    await bob.as.mutation(api.tools.create, { ...sampleTool, name: "Rake" });
    expect((await alice.as.query(api.tools.listMine, { today })).map((x) => x.name)).toEqual([sampleTool.name]);
  });
});
