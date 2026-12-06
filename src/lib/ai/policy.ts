import "server-only";
import { isBlockedAddress } from "@/lib/attachments/remote";
import type { UrlRules } from "./url";

/*
 * Whether a provider on this machine (http://localhost, any port) may be used: in development, or
 * when the operator sets NEXUS_AI_ALLOW_LOCAL=1 (the end-to-end suite runs a fake provider on
 * 127.0.0.1). Production leaves it off: then only https on the standard port, and never a private,
 * loopback or link-local address.
 */
export function allowLocalProviders(): boolean {
  return process.env.NODE_ENV === "development" || process.env.NEXUS_AI_ALLOW_LOCAL === "1";
}

export const urlRules = (): UrlRules => ({ allowLocal: allowLocalProviders() });

const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;

/** The address check for provider requests: loopback is allowed only with local providers on. */
export function providerAddressBlocked(address: string): boolean {
  if (allowLocalProviders() && LOOPBACK.test(address)) return false;
  return isBlockedAddress(address);
}

/** Limits of one chat turn. */
export const AI_LIMITS = {
  messageChars: 8_000,
  /** Earlier messages sent along with a new one. */
  historyMessages: 24,
  historyChars: 60_000,
  /** The open note offered as context. */
  contextChars: 24_000,
  toolIterations: 8,
  /** A tool result handed back to the model. */
  toolResultChars: 24_000,
  maxOutputTokens: 8_192,
  /** Reply text kept per turn; a provider streaming more is cut off. */
  replyChars: 200_000,
  requestTimeoutMs: 90_000,
  turnTimeoutMs: 180_000,
  chatsPerMinute: 20,
  conversationsListed: 50,
  messagesPerConversation: 400,
} as const;
