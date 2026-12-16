import { ConvexError } from "convex/values";

export type AppErrorCode =
  | "UNAUTHENTICATED"
  | "USER_NOT_FOUND"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "CONFLICT";

export type AppErrorData = { code: AppErrorCode; message: string };

// ConvexError data reaches the client intact, so the UI can map codes to
// messages without parsing strings. Messages are user-facing and must never
// include other users' data or internal ids.
export function appError(
  code: AppErrorCode,
  message: string,
): ConvexError<AppErrorData> {
  return new ConvexError({ code, message });
}
