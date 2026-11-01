/**
 * pi-runat entrypoint.
 *
 * Inherited from pi-given: registers the `--given`, `--given-user-message`,
 * and `--given-assistant-message` flags and injects the resulting messages at
 * the front of the conversation before each LLM call.
 *
 * Added by pi-runat: registers the `--runat [user@]host[:path/to/directory]`
 * flag. When present, verifies connectivity (which also resolves the remote
 * home directory), then registers SSH-backed definitions for all seven
 * standard tools and routes user-initiated bash through the same operations.
 *
 * Both features are no-ops when their flags are absent.
 */

import { spawn } from "node:child_process";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { collectGivenFlags } from "../lib/flags.ts";
import { resolveGivenMessages, toAgentMessages } from "../lib/messages.ts";
import { createGrepToolDefinition } from "../lib/grep.ts";
import { resolveRemoteCwd } from "../lib/paths.ts";
import { parseRunat, RunatError, targetString, type RunatTarget } from "../lib/runat.ts";
import {
  createSshBashOperations,
  createSshEditOperations,
  createSshFindOperations,
  createSshLsOperations,
  createSshReadOperations,
  createSshWriteOperations,
  sshCollect,
  type SshContext,
  type SshDeps,
} from "../lib/ssh.ts";

export default function (pi: ExtensionAPI) {
  setupGiven(pi, process.argv);
  return setupRunat(pi, process.argv);
}

/**
 * Core setup, separated from the default export so unit tests can drive it
 * with a mock `pi` API, a controlled argv, and injected spawn/fetch.
 */
export async function setupRunat(pi: ExtensionAPI, argv: readonly string[], deps: SshDeps = { spawn }) {
  pi.registerFlag("runat", {
    type: "string",
    description:
      "Run all tool execution on [user@]host[:path/to/directory] over SSH. " +
      "Without a path, commands start from the remote user's home directory.",
  });
  const value = collectRunatFlag(argv, flagString(pi.getFlag("runat")));
  if (value === undefined) {
    return;
  }
  const target = parseRunat(value);
  const remoteHome = await checkConnection(target, deps);
  const remoteCwd = resolveRemoteCwd(target.path, remoteHome);
  const ctx: SshContext = {
    target: targetString(target),
    localCwd: process.cwd(),
    remoteHome,
    remoteCwd,
  };
  const cwd = process.cwd();
  pi.registerTool(createBashToolDefinition(cwd, { operations: createSshBashOperations(ctx, deps) }));
  pi.registerTool(createReadToolDefinition(cwd, { operations: createSshReadOperations(ctx, deps) }));
  pi.registerTool(createWriteToolDefinition(cwd, { operations: createSshWriteOperations(ctx, deps) }));
  pi.registerTool(createEditToolDefinition(cwd, { operations: createSshEditOperations(ctx, deps) }));
  pi.registerTool(createGrepToolDefinition(ctx, deps));
  pi.registerTool(createLsToolDefinition(cwd, { operations: createSshLsOperations(ctx, deps) }));
  pi.registerTool(createFindToolDefinition(cwd, { operations: createSshFindOperations(ctx, deps) }));
  pi.on("user_bash", () => ({ operations: createSshBashOperations(ctx, deps) }));
}

/**
 * Verify the target is reachable and resolve the remote home directory with a
 * single `ssh <target> "pwd"` round trip.
 *
 * @throws {RunatError} when the connection fails or the home cannot be read.
 */
async function checkConnection(target: RunatTarget, deps: SshDeps): Promise<string> {
  const dest = targetString(target);
  const { exitCode, output } = await sshCollect(dest, "pwd", {}, deps);
  if (exitCode !== 0) {
    const detail = output.trim();
    throw new RunatError(`Cannot connect to ${dest}${detail.length > 0 ? `: ${detail}` : ""}`);
  }
  const home = output.trim().split("\n").pop()?.trim() ?? "";
  if (home.length === 0) {
    throw new RunatError(`Cannot determine the remote home directory for ${dest}`);
  }
  return home;
}

/**
 * Read the `--runat` value from argv, falling back to `pi.getFlag()` when argv
 * scanning finds nothing (covers load paths where argv is unavailable, e.g.
 * RPC).
 */
function collectRunatFlag(argv: readonly string[], fallback: string | undefined): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--runat") {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("-")) {
        throw new RunatError("--runat requires a value");
      }
      return next;
    }
    if (arg.startsWith("--runat=")) {
      const value = arg.slice("--runat=".length);
      if (value.length === 0) {
        throw new RunatError("--runat requires a value");
      }
      return value;
    }
  }
  return fallback;
}

function flagString(value: boolean | string | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * pi-given setup: registers the given-message flags and prepends the resolved
 * messages to the conversation before each LLM call.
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
