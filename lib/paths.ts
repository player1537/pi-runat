/**
 * Path mapping between the local session and the remote working directory,
 * plus shell quoting for remote command construction.
 *
 * The built-in tools resolve relative paths against the local session cwd
 * before calling their operations, so operations receive local-absolute paths.
 * `remotePath` re-roots paths under the local cwd onto the remote working
 * directory; absolute paths outside the local cwd pass through unchanged.
 */

import path from "node:path";

/**
 * Map a local-resolved path to the equivalent remote path.
 *
 * - `p` under `<localCwd>/` → `<remoteCwd>/` + rest
 * - `p == localCwd` → `remoteCwd`
 * - anything else (an absolute path outside the local cwd) → unchanged
 */
export function remotePath(localPath: string, localCwd: string, remoteCwd: string): string {
  const resolved = path.resolve(localPath);
  const resolvedCwd = path.resolve(localCwd);
  if (resolved === resolvedCwd) {
    return remoteCwd;
  }
  const prefix = resolvedCwd.endsWith(path.sep) ? resolvedCwd : `${resolvedCwd}${path.sep}`;
  if (resolved.startsWith(prefix)) {
    return path.posix.join(remoteCwd, resolved.slice(prefix.length));
  }
  return resolved;
}

/**
 * Resolve the remote working directory from the optional `--runat` path and
 * the remote home directory (resolved at startup).
 *
 * - no path → remote home
 * - `~` or `~/...` → expanded against the remote home
 * - absolute path → used as-is
 * - relative path → joined under the remote home
 */
export function resolveRemoteCwd(runatPath: string | undefined, remoteHome: string): string {
  if (runatPath === undefined || runatPath === "~") {
    return remoteHome;
  }
  if (runatPath.startsWith("~/")) {
    return path.posix.join(remoteHome, runatPath.slice(2));
  }
  if (runatPath.startsWith("/")) {
    return runatPath;
  }
  return path.posix.join(remoteHome, runatPath);
}

/**
 * Single-quote a string for the remote POSIX shell, escaping embedded single
 * quotes with the standard `'\''` sequence.
 */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
