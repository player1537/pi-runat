/**
 * Collects the `--given`, `--given-user-message`, and `--given-assistant-message`
 * flag values in order.
 *
 * The Pi CLI keeps only the last value per unknown flag, so repeated flags cannot
 * be read through `pi.getFlag()`. Instead we scan `process.argv` for every
 * occurrence, falling back to `pi.getFlag()` when argv scanning finds nothing
 * (covers load paths where argv is unavailable, e.g. RPC).
 */

export type GivenMessageType = "user" | "assistant";

export interface GivenFlagValue {
  text: string;
  /** Explicit type from `--given-user-message` / `--given-assistant-message`. */
  forcedType?: GivenMessageType;
}

/** Thrown when a flag value is missing or malformed. */
export class FlagError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FlagError";
  }
}

interface GivenFlagSpec {
  flag: string;
  forcedType?: GivenMessageType;
}

const GIVEN_FLAGS: readonly GivenFlagSpec[] = [
  { flag: "given" },
  { flag: "given-user-message", forcedType: "user" },
  { flag: "given-assistant-message", forcedType: "assistant" },
];

/**
 * Collect every given-message flag value from an argv array, in order.
 *
 * @throws {FlagError} when a flag token has no value.
 */
export function collectGivenFlags(
  argv: readonly string[],
  fallbacks: { given?: string; user?: string; assistant?: string },
): GivenFlagValue[] {
  const found: GivenFlagValue[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const spec = GIVEN_FLAGS.find(
      (candidate) => arg === `--${candidate.flag}` || arg.startsWith(`--${candidate.flag}=`),
    );
    if (spec === undefined) {
      continue;
    }
    let value: string;
    if (arg === `--${spec.flag}`) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("-")) {
        throw new FlagError(`--${spec.flag} requires a value`);
      }
      value = next;
      i += 1;
    } else {
      value = arg.slice(`--${spec.flag}=`.length);
      if (value.length === 0) {
        throw new FlagError(`--${spec.flag} requires a value`);
      }
    }
    found.push({
      text: value,
      ...(spec.forcedType !== undefined && { forcedType: spec.forcedType }),
    });
  }
  if (found.length > 0) {
    return found;
  }
  const fallbackEntries: GivenFlagValue[] = [];
  if (fallbacks.given !== undefined && fallbacks.given.length > 0) {
    fallbackEntries.push({ text: fallbacks.given });
  }
  if (fallbacks.user !== undefined && fallbacks.user.length > 0) {
    fallbackEntries.push({ text: fallbacks.user, forcedType: "user" });
  }
  if (fallbacks.assistant !== undefined && fallbacks.assistant.length > 0) {
    fallbackEntries.push({ text: fallbacks.assistant, forcedType: "assistant" });
  }
  return fallbackEntries;
}