import { describe, expect, test, vi } from "vitest";
import { CONVEX_JWT_TEMPLATE, fetchConvexToken } from "../lib/convexToken";

describe("fetchConvexToken", () => {
  // Regression: the session token (no template) lacks the role claim, which
  // synced every admin as a regular user.
  test("always requests the convex JWT template", async () => {
    const getToken = vi.fn().mockResolvedValue("jwt");
    expect(await fetchConvexToken(getToken, false)).toBe("jwt");
    expect(getToken).toHaveBeenCalledWith({ template: CONVEX_JWT_TEMPLATE, skipCache: false });
    expect(CONVEX_JWT_TEMPLATE).toBe("convex");
  });

  test("passes forceRefreshToken through as skipCache", async () => {
    const getToken = vi.fn().mockResolvedValue("jwt");
    await fetchConvexToken(getToken, true);
    expect(getToken).toHaveBeenCalledWith({ template: "convex", skipCache: true });
  });

  test("returns null instead of throwing when Clerk fails", async () => {
    const getToken = vi.fn().mockRejectedValue(new Error("network"));
    expect(await fetchConvexToken(getToken, false)).toBeNull();
  });
});
