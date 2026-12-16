import { z } from "zod";

function formatZodIssuePath(path: readonly PropertyKey[]): string {
  if (path.length === 0) {
    return "";
  }
  const parts: string[] = [];
  for (const segment of path) {
    if (typeof segment === "number") {
      parts.push(`#${String(segment + 1)}`);
    } else if (typeof segment === "string") {
      parts.push(segment);
    }
  }
  return parts.join(" ");
}

function formatZodError(error: z.ZodError): string {
  const uniqueMessages = new Set<string>();
  for (const issue of error.issues) {
    const location = formatZodIssuePath(issue.path);
    const entry =
      location.length > 0 ? `${location}: ${issue.message}` : issue.message;
    uniqueMessages.add(entry);
    if (uniqueMessages.size >= 3) {
      break;
    }
  }
  if (uniqueMessages.size === 0) {
    return "Validation failed.";
  }
  return Array.from(uniqueMessages).join(" ");
}

/**
 * Extracts a human-readable message from an unknown thrown value.
 *
 * @param error unknown error object caught in a try block
 * @returns non-empty string description of the failure
 */
export function toErrorMessage(error: unknown): string {
  if (error instanceof z.ZodError) {
    return formatZodError(error);
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }
  return "An unexpected error occurred.";
}
