import { ConvexError } from "convex/values";

const FALLBACK = "Something went wrong. Please try again.";

/**
 * User-facing text for a failed Convex call. Only messages the backend chose
 * to expose (ConvexError data) are shown; anything else, such as an internal
 * error or a validator failure, gets a generic message.
 */
export function errorMessage(error: unknown): string {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    if (typeof data === "object" && data !== null && "message" in data) {
      const message = (data as { message: unknown }).message;
      if (typeof message === "string") return message;
    }
  }
  return FALLBACK;
}
