/**
 * SSH-backed operations for the standard Pi tools.
 *
 * Every operation runs a plain `ssh <target> "command"` (no ControlMaster, no
 * connection reuse). Paths arrive resolved against the local session cwd, so
 * they are re-rooted onto the remote working directory via `remotePath`.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import os from "node:os";
import type {
  BashOperations,
  EditOperations,
  FindOperations,
  LsOperations,
  ReadOperations,
  WriteOperations,
} from "@earendil-works/pi-coding-agent";
import { detectSupportedImageMimeType } from "./mime.ts";
import { remotePath, shellQuote } from "./paths.ts";
import { ensureRemoteTool } from "./tools.ts";

/** Shared context for all SSH operations. */
export interface SshContext {
  /** ssh destination argument, e.g. `server` or `bob@server`. */
  target: string;
  /** Local session working directory (path mapping base). */
  localCwd: string;
  /** Remote home directory, resolved at startup. */
  remoteHome: string;
  /** Remote working directory: the `--runat` path or the remote home. */
  remoteCwd: string;
}

/** Injectable process/fetch functions for tests. */
export interface SshDeps {
  spawn: typeof spawn;
  fetch?: typeof fetch;
}

export interface SshExecOptions {
  /** Receives combined stdout and stderr chunks. */
  onData: (data: Buffer) => void;
  signal?: AbortSignal;
  /** Timeout in seconds. */
  timeout?: number;
  /** Content to write to the remote command's stdin. */
  input?: string | Buffer;
}

export interface SshExecResult {
  exitCode: number | null;
}

const MARKER_PREFIX = "pi-runat-marker-";

/**
 * Prefix a remote command with a unique marker line. Remote shells may print
 * noise to stdout before the command runs (login scripts, MOTDs, dotfile
 * syncs); the marker lets `sshExec` strip everything before it so callers see
 * only the command's real output.
 */
function buildMarkerCommand(remoteCommand: string): { command: string; marker: string } {
  const marker = `${MARKER_PREFIX}${randomUUID()}`;
  return { command: `printf '%s\\n' '${marker}' && ${remoteCommand}`, marker };
}

/**
 * Run one remote command over SSH.
 *
 * Mirrors the local bash tool's exec contract: streams stdout and stderr via
 * `onData`, kills the child and throws `"aborted"` on abort, kills the child
 * and throws `"timeout:<secs>"` on timeout, and reports signal terminations as
 * `128 + signal`.
 *
 * The command is prefixed with a unique marker line; everything before it is
 * treated as shell noise and stripped from the stream. If the marker never
 * appears (for example the shell dies before running the command), the
 * buffered output is flushed as-is on close.
 */
export function sshExec(
  target: string,
  remoteCommand: string,
  options: SshExecOptions,
  deps: SshDeps = { spawn },
): Promise<SshExecResult> {
  return new Promise((resolve, reject) => {
    const { command, marker } = buildMarkerCommand(remoteCommand);
    let settled = false;
    const settle = (fn: () => void) => {
      if (!settled) {
        settled = true;
        fn();
      }
    };
    let child: ChildProcess;
    try {
      child = deps.spawn("ssh", [target, command], { stdio: ["pipe", "pipe", "pipe"] });
    } catch (err) {
      reject(err);
      return;
    }
    const { onData, signal, timeout, input } = options;
    let timeoutHandle: NodeJS.Timeout | undefined;
    let timedOut = false;
    const onAbort = () => {
      child.kill();
    };
    if (signal !== undefined) {
      if (signal.aborted) {
        child.kill();
      } else {
        signal.addEventListener("abort", onAbort, { once: true });
      }
    }
    if (timeout !== undefined) {
      timeoutHandle = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, timeout * 1000);
    }
    let markerSeen = false;
    let pending = Buffer.alloc(0);
    const filteredOnData = (data: Buffer) => {
      if (markerSeen) {
        onData(data);
        return;
      }
      pending = Buffer.concat([pending, data]);
      const markerIndex = pending.indexOf(marker);
      if (markerIndex === -1) {
        return;
      }
      const after = pending.subarray(markerIndex + marker.length);
      const newlineIndex = after.indexOf("\n");
      if (newlineIndex === -1) {
        // The rest of the marker line has not arrived yet.
        pending = after;
        return;
      }
      markerSeen = true;
      const rest = after.subarray(newlineIndex + 1);
      pending = Buffer.alloc(0);
      if (rest.length > 0) {
        onData(rest);
      }
    };
    child.stdout?.on("data", filteredOnData);
    child.stderr?.on("data", filteredOnData);
    if (input !== undefined) {
      child.stdin?.write(input);
    }
    child.stdin?.end();
    child.on("error", (err) => {
      settle(() => reject(err));
    });
    child.on("close", (code, signalCode) => {
      if (!markerSeen && pending.length > 0) {
        onData(pending);
      }
      if (timeoutHandle !== undefined) {
        clearTimeout(timeoutHandle);
      }
      signal?.removeEventListener("abort", onAbort);
      settle(() => {
        if (signal?.aborted) {
          reject(new Error("aborted"));
          return;
        }
        if (timedOut) {
          reject(new Error(`timeout:${timeout}`));
          return;
        }
        const exitCode =
          code ?? (signalCode ? 128 + (os.constants.signals[signalCode] ?? 0) : 1);
        resolve({ exitCode });
      });
    });
  });
}

/** Run a remote command and collect its combined output as text. */
export async function sshCollect(
  target: string,
  remoteCommand: string,
  options: Omit<SshExecOptions, "onData"> = {},
  deps: SshDeps = { spawn },
): Promise<{ exitCode: number | null; output: string }> {
  const chunks: Buffer[] = [];
  const result = await sshExec(
    target,
    remoteCommand,
    { ...options, onData: (data) => chunks.push(data) },
    deps,
  );
  return { exitCode: result.exitCode, output: Buffer.concat(chunks).toString("utf-8") };
}

function mapPath(ctx: SshContext): (localPath: string) => string {
  return (localPath) => remotePath(localPath, ctx.localCwd, ctx.remoteCwd);
}

/** Operations for the `bash` tool: run the command in the remote working directory. */
export function createSshBashOperations(ctx: SshContext, deps: SshDeps = { spawn }): BashOperations {
  return {
    exec: async (command, _cwd, { onData, signal, timeout }) => {
      // ssh already starts in the remote home, so no cd is needed there.
      const remoteCommand =
        ctx.remoteCwd === ctx.remoteHome
          ? command
          : `cd ${shellQuote(ctx.remoteCwd)} && ${command}`;
      return sshExec(ctx.target, remoteCommand, { onData, signal, timeout }, deps);
    },
  };
}

/** Operations for the `read` tool: fetch file bytes over SSH. */
export function createSshReadOperations(ctx: SshContext, deps: SshDeps = { spawn }): ReadOperations {
  const map = mapPath(ctx);
  const readFile = async (absolutePath: string): Promise<Buffer> => {
    const remote = map(absolutePath);
    const chunks: Buffer[] = [];
    const result = await sshExec(
      ctx.target,
      `cat ${shellQuote(remote)}`,
      { onData: (data) => chunks.push(data) },
      deps,
    );
    if (result.exitCode !== 0) {
      throw new Error(`Failed to read remote file ${remote}`);
    }
    return Buffer.concat(chunks);
  };
  return {
    readFile,
    access: async (absolutePath) => {
      const remote = map(absolutePath);
      const result = await sshExec(
        ctx.target,
        `test -r ${shellQuote(remote)}`,
        { onData: () => {} },
        deps,
      );
      if (result.exitCode !== 0) {
        throw new Error(`Remote file is not readable: ${remote}`);
      }
    },
    detectImageMimeType: async (absolutePath) => {
      const buffer = await readFile(absolutePath);
      return detectSupportedImageMimeType(buffer);
    },
  };
}

/** Operations for the `write` tool: write file contents over SSH. */
export function createSshWriteOperations(
  ctx: SshContext,
  deps: SshDeps = { spawn },
): WriteOperations {
  const map = mapPath(ctx);
  return {
    writeFile: async (absolutePath, content) => {
      const remote = map(absolutePath);
      const result = await sshExec(
        ctx.target,
        `cat > ${shellQuote(remote)}`,
        { onData: () => {}, input: content },
        deps,
      );
      if (result.exitCode !== 0) {
        throw new Error(`Failed to write remote file ${remote}`);
      }
    },
    mkdir: async (dir) => {
      const remote = map(dir);
      const result = await sshExec(
        ctx.target,
        `mkdir -p ${shellQuote(remote)}`,
        { onData: () => {} },
        deps,
      );
      if (result.exitCode !== 0) {
        throw new Error(`Failed to create remote directory ${remote}`);
      }
    },
  };
}

/** Operations for the `edit` tool: read-modify-write over SSH. */
export function createSshEditOperations(ctx: SshContext, deps: SshDeps = { spawn }): EditOperations {
  const read = createSshReadOperations(ctx, deps);
  const write = createSshWriteOperations(ctx, deps);
  return {
    readFile: read.readFile,
    writeFile: write.writeFile,
    access: read.access,
  };
}

/** Operations for the `ls` tool: list remote directory entries. */
export function createSshLsOperations(ctx: SshContext, deps: SshDeps = { spawn }): LsOperations {
  const map = mapPath(ctx);
  return {
    exists: async (absolutePath) => {
      const remote = map(absolutePath);
      const result = await sshExec(
        ctx.target,
        `test -e ${shellQuote(remote)}`,
        { onData: () => {} },
        deps,
      );
      return result.exitCode === 0;
    },
    stat: async (absolutePath) => {
      const remote = map(absolutePath);
      const isDir = await sshExec(
        ctx.target,
        `test -d ${shellQuote(remote)}`,
        { onData: () => {} },
        deps,
      );
      if (isDir.exitCode === 0) {
        return { isDirectory: () => true };
      }
      const exists = await sshExec(
        ctx.target,
        `test -e ${shellQuote(remote)}`,
        { onData: () => {} },
        deps,
      );
      if (exists.exitCode !== 0) {
        throw new Error(`Remote path not found: ${remote}`);
      }
      return { isDirectory: () => false };
    },
    readdir: async (absolutePath) => {
      const remote = map(absolutePath);
      const chunks: Buffer[] = [];
      const result = await sshExec(
        ctx.target,
        `ls -1 ${shellQuote(remote)}`,
        { onData: (data) => chunks.push(data) },
        deps,
      );
      if (result.exitCode !== 0) {
        throw new Error(`Failed to list remote directory ${remote}`);
      }
      return Buffer.concat(chunks)
        .toString("utf-8")
        .split("\n")
        .filter((line) => line.length > 0);
    },
  };
}

/** Operations for the `find` tool: glob over the remote filesystem. */
export function createSshFindOperations(ctx: SshContext, deps: SshDeps = { spawn }): FindOperations {
  const map = mapPath(ctx);
  return {
    exists: async (absolutePath) => {
      const remote = map(absolutePath);
      const result = await sshExec(
        ctx.target,
        `test -e ${shellQuote(remote)}`,
        { onData: () => {} },
        deps,
      );
      return result.exitCode === 0;
    },
    glob: async (pattern, cwd, { ignore, limit }) => {
      const remoteCwd = map(cwd);
      const fdPath = await ensureRemoteTool(ctx, "fd", deps);
      if (fdPath !== undefined) {
        const flags = ["--glob", "--color=never", "--hidden", "--max-results", String(limit)];
        const excludes = ignore.flatMap((ignored) => ["--exclude", shellQuote(ignored)]);
        const trailing = ["--", shellQuote(pattern), shellQuote(remoteCwd)];
        const chunks: Buffer[] = [];
        const result = await sshExec(
          ctx.target,
          `${fdPath} ${[...flags, ...excludes, ...trailing].join(" ")}`,
          { onData: (data) => chunks.push(data) },
          deps,
        );
        if (result.exitCode !== 0) {
          throw new Error(`Failed to run fd on the remote host`);
        }
        return Buffer.concat(chunks)
          .toString("utf-8")
          .split("\n")
          .filter((line) => line.length > 0);
      }
      // Fallback: plain find. `-path` globs match across directories, so `*`
      // behaves like fd's `**` for the common patterns.
      const ignoreArgs = ignore
        .map((ignored) => `-not -path ${shellQuote(ignored)}`)
        .join(" ");
      const chunks: Buffer[] = [];
      const result = await sshExec(
        ctx.target,
        `find ${shellQuote(remoteCwd)} -path ${shellQuote(pattern)} ${ignoreArgs} 2>/dev/null | head -n ${limit}`,
        { onData: (data) => chunks.push(data) },
        deps,
      );
      if (result.exitCode !== 0) {
        throw new Error(`Failed to run find on the remote host`);
      }
      return Buffer.concat(chunks)
        .toString("utf-8")
        .split("\n")
        .filter((line) => line.length > 0);
    },
  };
}
