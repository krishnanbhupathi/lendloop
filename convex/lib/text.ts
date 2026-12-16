import { appError } from "./errors";

export const LIMITS = {
  toolName: { min: 2, max: 80 },
  toolDescription: { min: 0, max: 500 },
  userName: { min: 1, max: 80 },
  pickupNote: { min: 0, max: 200 },
} as const;

/**
 * Trims and length-checks free text. Convex validators check types only, so
 * length limits live here and every text input goes through this function.
 */
export function cleanText(
  value: string,
  field: string,
  limits: { min: number; max: number },
): string {
  const trimmed = value.trim();
  if (trimmed.length < limits.min || trimmed.length > limits.max) {
    throw appError(
      "INVALID_INPUT",
      limits.min > 0
        ? `${field} must be ${limits.min}–${limits.max} characters.`
        : `${field} must be at most ${limits.max} characters.`,
    );
  }
  return trimmed;
}
