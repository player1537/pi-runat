/**
 * pi-given entrypoint.
 *
 * Registers the `--given`, `--given-user-message`, and `--given-assistant-message`
 * flags, resolves them into a strict user/assistant alternation, and injects the
 * resulting messages at the front of the conversation before each LLM call.
 *
 * The factory is a no-op when no `--given` flag is present: no messages are
 * injected and no handlers are registered.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { collectGivenFlags } from "../lib/flags.ts";
import { resolveGivenMessages, toAgentMessages } from "../lib/messages.ts";

export default function (pi: ExtensionAPI) {
  setupGiven(pi, process.argv);
}

/**
 * Core setup, separated from the default export so unit tests can drive it
 * with a mock `pi` API and a controlled argv.
 */
export function setupGiven(pi: ExtensionAPI, argv: readonly string[]) {
  pi.registerFlag("given", {
    type: "string",
    description:
      "User or assistant message to prepend to the conversation. May be repeated; " +
      "types alternate starting with a user message.",
  });
  pi.registerFlag("given-user-message", {
    type: "string",
    description:
      "User message to prepend, explicitly typed for readability. Errors if the " +
      "inferred type at this position would differ. May be repeated.",
  });
  pi.registerFlag("given-assistant-message", {
    type: "string",
    description:
      "Assistant message to prepend, explicitly typed for readability. Errors if " +
      "the inferred type at this position would differ. May be repeated.",
  });

  const givens = collectGivenFlags(argv, {
    given: flagString(pi.getFlag("given")),
    user: flagString(pi.getFlag("given-user-message")),
    assistant: flagString(pi.getFlag("given-assistant-message")),
  });
  if (givens.length === 0) {
    return;
  }

  // Resolve up front; any alternation conflict is a startup error.
  const messages = toAgentMessages(resolveGivenMessages(givens));

  // The `context` event fires before each LLM call with the conversation
  // (without system messages) and its result is used for that request only,
  // so prepending each time is idempotent and never persists to the transcript.
  pi.on("context", (event) => {
    return { messages: [...messages, ...event.messages] };
  });
}

function flagString(value: boolean | string | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}