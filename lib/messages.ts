/**
 * Resolves the collected `--given` flag values into a strict user/assistant
 * alternation and converts them to AgentMessages for context injection.
 *
 * The full conversation is the given messages followed by the `-p` prompt,
 * which is always a user message. Types strictly alternate starting with a
 * user message, so position i (0-based) is a user message when i is even and
 * an assistant message when i is odd. The prompt occupies position N (N = the
 * number of given messages) and must be a user message, so N must be even.
 * Explicit `--given-user-message` / `--given-assistant-message` flags must
 * match the inferred type at their position.
 */

import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { GivenFlagValue, GivenMessageType } from "./flags.ts";

export interface ResolvedMessage {
  text: string;
  type: GivenMessageType;
}

/** Thrown when the given messages cannot form a valid alternation. */
export class GivenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GivenError";
  }
}

/**
 * Resolve collected flag values into typed messages.
 *
 * @throws {GivenError} when the count is odd or a forced type conflicts with
 *   the inferred alternation.
 */
export function resolveGivenMessages(givens: readonly GivenFlagValue[]): ResolvedMessage[] {
  if (givens.length % 2 !== 0) {
    throw new GivenError(
      "The -p prompt is a user message, so the message before it must be an assistant message. " +
        "Pass an even number of --given messages (for example --given A --given B -p C).",
    );
  }
  return givens.map((given, index) => {
    const inferred: GivenMessageType = index % 2 === 0 ? "user" : "assistant";
    if (given.forcedType !== undefined && given.forcedType !== inferred) {
      const flag =
        given.forcedType === "user" ? "--given-user-message" : "--given-assistant-message";
      throw new GivenError(
        `${flag} at position ${index + 1} conflicts with the ${inferred} message inferred at that position`,
      );
    }
    return { text: given.text, type: inferred };
  });
}

const EMPTY_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/**
 * Convert resolved messages to AgentMessages. Assistant messages are fabricated
 * with placeholder model metadata; providers only read `role` and `content`.
 */
export function toAgentMessages(resolved: readonly ResolvedMessage[]): AgentMessage[] {
  const timestamp = Date.now();
  return resolved.map((message) =>
    message.type === "user"
      ? { role: "user", content: message.text, timestamp }
      : {
          role: "assistant",
          content: [{ type: "text", text: message.text }],
          api: "pi-given",
          provider: "pi-given",
          model: "pi-given",
          usage: EMPTY_USAGE,
          stopReason: "stop",
          timestamp,
        },
  );
}