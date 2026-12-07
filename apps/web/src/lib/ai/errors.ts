import { HttpError } from "@/lib/session";

/** An error the panel can both show (message) and act on (error: a code such as "no_key"). */
export const aiError = (status: number, code: string, message: string, extra: Record<string, unknown> = {}) =>
  new HttpError(status, message, { error: code, message, ...extra });
