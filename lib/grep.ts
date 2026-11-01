/**
 * Custom `grep` tool that runs ripgrep on the remote host.
 *
 * The built-in grep always spawns local ripgrep and its operations only cover
 * path checks and context reads, so it cannot be delegated through operations.
 * This definition mirrors the built-in's schema and runs
 * `ssh <target> "rg --line-number --color=never ..."`, returning plain-text
 * `path:line:content` matches truncated to the requested limit.
 */

import path from "node:path";
import { spawn } from "node:child_process";
import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { shellQuote } from "./paths.ts";
import { sshExec, type SshContext, type SshDeps } from "./ssh.ts";
import { ensureRemoteTool } from "./tools.ts";

const grepSchema = Type.Object({
  pattern: Type.String({ description: "Pattern to search for" }),
  path: Type.Optional(
    Type.String({ description: "File or directory to search (default: remote working directory)" }),
  ),
  glob: Type.Optional(
    Type.String({ description: "Filter files by glob pattern, e.g. '*.ts' or '**/*.spec.ts'" }),
  ),
  ignoreCase: Type.Optional(Type.Boolean({ description: "Case-insensitive search" })),
  literal: Type.Optional(Type.Boolean({ description: "Treat the pattern as a literal string" })),
  context: Type.Optional(
    Type.Number({ description: "Number of context lines before and after each match" }),
  ),
  limit: Type.Optional(Type.Number({ description: "Maximum number of matches (default: 100)" })),
});

const DEFAULT_LIMIT = 100;

function resolveSearchPath(searchDir: string | undefined, remoteCwd: string): string {
  if (searchDir === undefined || searchDir === ".") {
    return remoteCwd;
  }
  if (searchDir.startsWith("/")) {
    return searchDir;
  }
  return path.posix.join(remoteCwd, searchDir);
}

/** Create the remote `grep` tool definition for the given SSH context. */
export function createGrepToolDefinition(
  ctx: SshContext,
  deps: SshDeps = { spawn },
): ToolDefinition<typeof grepSchema, undefined> {
  return {
    name: "grep",
    label: "grep",
    description:
      "Search file contents for a pattern on the remote host. Returns matching lines with file paths and line numbers. Respects .gitignore.",
    promptSnippet: "Search file contents for patterns (respects .gitignore)",
    promptGuidelines: [],
    parameters: grepSchema,
    constrainedSampling: { type: "json_schema", strict: "prefer" },
    async execute(_toolCallId, input, signal) {
      const { pattern, path: searchDir, glob, ignoreCase, literal, context, limit } = input;
      const searchPath = resolveSearchPath(searchDir, ctx.remoteCwd);
      const rgPath = await ensureRemoteTool(ctx, "rg", deps);
      if (rgPath === undefined) {
        return {
          content: [
            {
              type: "text",
              text: "ripgrep (rg) is not available on the remote host and could not be installed automatically. Install it manually (for example with your package manager).",
            },
          ],
          details: undefined,
          isError: true,
        };
      }
      const flags = ["--line-number", "--color=never", "--hidden"];
      if (ignoreCase) {
        flags.push("--ignore-case");
      }
      if (literal) {
        flags.push("--fixed-strings");
      }
      const globArgs = glob !== undefined ? ["--glob", shellQuote(glob)] : [];
      const contextArgs = context !== undefined && context > 0 ? ["-C", String(context)] : [];
      const trailing = ["--", shellQuote(pattern), shellQuote(searchPath)];
      const chunks: Buffer[] = [];
      const result = await sshExec(
        ctx.target,
        `${rgPath} ${[...flags, ...globArgs, ...contextArgs, ...trailing].join(" ")}`,
        { onData: (data) => chunks.push(data), signal },
        deps,
      );
      const output = Buffer.concat(chunks).toString("utf-8").trimEnd();
      // rg exits 1 when there are no matches, which is a valid empty result.
      if (result.exitCode !== 0 && result.exitCode !== 1) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to run ripgrep on the remote host: ${output.trim() || `exit code ${result.exitCode}`}`,
            },
          ],
          details: undefined,
          isError: true,
        };
      }
      const effectiveLimit = Math.max(1, limit ?? DEFAULT_LIMIT);
      const lines = output.split("\n");
      const truncated = lines.length > effectiveLimit;
      let text = lines.slice(0, effectiveLimit).join("\n");
      if (truncated) {
        text += `\n\n[Showing first ${effectiveLimit} of ${lines.length} matches]`;
      }
      if (text.trim().length === 0) {
        text = "No matches found";
      }
      return { content: [{ type: "text", text }], details: undefined };
    },
  };
}
