/**
 * Extracts a human-readable message from an unknown thrown value.
 *
 * @param error unknown error object caught in a try block
 * @returns non-empty string description of the failure
 */
export function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }
  return "An unexpected error occurred.";
}
