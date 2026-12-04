import { ApiError } from "@/lib/api";

/**
 * What to tell the person when a cancel request failed, or null to say nothing.
 *
 * A 409 means the job had already finished by the time the click arrived. That is not an error to
 * report: the list refreshes right after and shows how it really ended.
 */
export function cancelErrorMessage(error: unknown): string | null {
  if (error instanceof ApiError) return error.status === 409 ? null : error.message;
  return "Could not cancel. Try again.";
}
