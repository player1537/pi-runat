/**
 * Parses the `--runat [user@]host[:path/to/directory]` flag value into its
 * components. The host is required; the user and the path are optional.
 */

export interface RunatTarget {
  /** Optional SSH user, from `user@host`. */
  user?: string;
  /** Required host. May be a bracketed IPv6 literal such as `[::1]`. */
  host: string;
  /** Optional remote directory, from `host:path`. */
  path?: string;
}

/** Thrown when a `--runat` value is missing or malformed. */
export class RunatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunatError";
  }
}

/**
 * Parse a `--runat` value of the form `[user@]host[:path]`.
 *
 * @throws {RunatError} when the value is empty, the user or host is empty, or
 *   a `:` is present with no path after it.
 */
export function parseRunat(value: string): RunatTarget {
  if (value.length === 0) {
    throw new RunatError("--runat requires a value");
  }
  let rest = value;
  let user: string | undefined;
  const atIndex = rest.indexOf("@");
  if (atIndex !== -1) {
    user = rest.slice(0, atIndex);
    rest = rest.slice(atIndex + 1);
    if (user.length === 0) {
      throw new RunatError("--runat requires a user before '@'");
    }
  }
  let host: string;
  let path: string | undefined;
  if (rest.startsWith("[")) {
    // Bracketed IPv6 literal: [::1] or [::1]:/path
    const closeBracket = rest.indexOf("]");
    if (closeBracket === -1) {
      throw new RunatError("--runat has an unterminated '[' in the host");
    }
    host = rest.slice(1, closeBracket);
    const after = rest.slice(closeBracket + 1);
    if (after.length > 0) {
      if (!after.startsWith(":")) {
        throw new RunatError(`--runat has unexpected text after the host: ${after}`);
      }
      path = after.slice(1);
    }
  } else {
    const colonIndex = rest.indexOf(":");
    if (colonIndex !== -1) {
      host = rest.slice(0, colonIndex);
      path = rest.slice(colonIndex + 1);
    } else {
      host = rest;
    }
  }
  if (host.length === 0) {
    throw new RunatError("--runat requires a host");
  }
  if (path !== undefined && path.length === 0) {
    throw new RunatError("--runat requires a path after ':'");
  }
  return {
    ...(user !== undefined && { user }),
    host,
    ...(path !== undefined && { path }),
  };
}

/** Render a parsed target as the `ssh` destination argument. */
export function targetString(target: RunatTarget): string {
  return target.user !== undefined ? `${target.user}@${target.host}` : target.host;
}
