## Context

`pi-runat` is a fresh copy of `pi-given` (see proposal.md — Why). The Pi extension API (`@earendil-works/pi-coding-agent`) exposes two facts that shape this design:

1. Every standard tool (`bash`, `read`, `write`, `edit`, `grep`, `find`, `ls`) is built on a pluggable operations interface whose doc comments explicitly name SSH delegation as the intended use (e.g. `BashOperations`: "Override these to delegate command execution to remote systems (for example SSH)").
2. Extension-registered tools override built-ins by name: `agent-session.js` builds the tool registry from built-ins first, then `toolRegistry.set(name, tool)` for each extension tool.

The tools resolve relative paths against the **local** session cwd (`ctx.cwd`) before calling operations, and the built-in `grep` always spawns local ripgrep — operations cannot take over its search.

## Goals / Non-Goals

**Goals:**
- Route all seven standard tools over plain `ssh` when `--runat` is present.
- One startup SSH round trip that both verifies connectivity and resolves the remote home directory.
- Reuse the built-in tool definitions (schema, prompt, truncation, rendering) wherever the operations interface allows; write one custom tool only where it does not (`grep`).
- Keep the package dependency-light: `typebox` (already in the tree) is the only new direct dependency.

**Non-Goals:**
- No sandboxing, permission layers, or host allowlists — the flag only routes execution.
- No ControlMaster, connection reuse, or ssh config generation — one `ssh` process per tool call.
- No system-prompt note about remote execution (deferred; may be added later).
- No remote `powershell` support; no Windows remote hosts.
- No sshfs or remote-mount approach.

## Decisions

### D1: Override built-in tools with SSH-backed operations

Register each tool via `createXToolDefinition(cwd, { operations })` with an SSH implementation of its operations interface, plus a custom `grep` tool (see D4). Because extension tools override built-ins by name, the model-facing surface (schema, prompt snippet, output truncation, rendering) is preserved exactly.

- **Alternatives considered:** sshfs mount (rejected: needs FUSE, doesn't route `bash`, contradicts "just run ssh"); running the whole agent remotely via `ssh host "pi ..."` (rejected: different product, requires remote pi install); `tool_call` event interception (rejected: that event can only block, not replace execution).

### D2: Path mapping rule in the operations layer

Operations receive paths already resolved against the local session cwd. Apply one rule in a shared helper:

```
remotePath(p):
  p starts with "<localCwd>/"  → "<remoteCwd>/" + rest
  p == localCwd                → remoteCwd
  otherwise                    → p            (absolute path, pass through)
```

- **Why:** `createXToolDefinition(cwd, ...)`'s cwd is only a fallback — in a session, `ctx.cwd` (local) wins, so relative paths arrive local-absolute. Re-rooting under `remoteCwd` is the only reliable interception point.
- **Alternatives considered:** passing the remote path as the definition cwd (doesn't work — `ctx.cwd` overrides it); asking the model to always use absolute paths (fragile).

### D3: Startup check doubles as home resolution

At load time, run `ssh <target> "pwd"`. On failure, abort startup with a clear error naming the target. On success, use the output as `remoteHome`, then `remoteCwd = path ?? remoteHome`, expanding a leading `~/` against `remoteHome` and joining bare relative paths under it.

- **Why:** the "remote home" default needs the home path locally (relative paths must resolve to remote-absolute strings before they reach SSH), and the check satisfies the fail-fast requirement with the same round trip.
- **Alternatives considered:** `echo $HOME` (equivalent; `pwd` is the same round trip); no check (rejected — user asked for one).

### D4: Custom `grep` tool running remote `rg`

The built-in grep spawns local ripgrep; its operations only cover path checks and context reads. Register a custom `grep` `ToolDefinition` (typebox schema mirroring the built-in: `pattern`, `path`, `glob`, `ignoreCase`, `literal`, `context`, `limit`) whose `execute` runs `ssh <target> "rg --line-number --color=never ..."` and returns plain-text `path:line:content` matches with line truncation.

- **Why:** the built-in's JSON parsing and formatting are not exported; a simpler text format is sufficient for the model and avoids reimplementing the built-in.
- **Alternatives considered:** leaving grep local (rejected — user wants all tools remote); reimplementing the built-in's JSON pipeline (unnecessary complexity).

### D5: Auto-install `rg` (and `fd`) on the remote host via static binaries

Before the first remote grep, check `command -v rg` over SSH. If missing, replicate the built-in's static-binary download mechanism on the remote host: detect the remote platform/arch (`uname -s` / `uname -m`), resolve the latest release via the GitHub `releases/latest` redirect (rate-limit-safe, same trick the built-in uses), download the `unknown-linux-musl` tarball (statically linked, distro-agnostic), extract, and install to `~/.local/bin/rg` with `chmod 755`. The same mechanism installs `fd` for the `find` tool. Installed binaries persist on the remote host, so later sessions skip the download.

- **Why:** mirrors the built-in's own mechanism (musl static binaries work on any Linux distro) and avoids the package-manager downsides: no `sudo`/root, no distro detection, no per-host reinstall.
- **Alternatives considered:** package-manager install (`apt-get`/`dnf`/`yum`/`apk`/`brew`) — rejected: needs root, distro probing, and diverges from the built-in's mechanism.
- **Not exported:** `ensureTool`/`getLatestVersion` are internal to `pi-coding-agent`, so the version-resolution logic (GitHub redirect → tag) is reimplemented locally (~20 lines) rather than imported.
- **Failure modes:** remote host lacks `curl` (fall back to `wget`); GitHub unreachable from the remote host; exotic arch with no published asset — each yields a clear tool error telling the user to install the tool manually.

### D6: `user_bash` consistency

Register a `user_bash` handler returning `{ operations: sshOperations }` so `!command` in the TUI uses the same SSH backend as the model's `bash` tool.

### D7: SSH command construction

- `spawn("ssh", [target, remoteCommand], ...)` with an args array — no local shell interpolation; the remote command is one argv element.
- `remoteCommand = path ? "cd <shellQuote(path)> && command" : command`; `shellQuote` single-quotes with `'\''` escaping so paths with spaces/metacharacters survive the remote shell.
- Every command is prefixed with a unique marker line (`printf '%s\n' 'pi-runat-marker-<uuid>' && ...`). `sshExec` strips everything before the marker from the stream, so login-script noise (MOTDs, dotfile syncs) never reaches tool output or output parsing. If the marker never appears (the shell dies before running the command), the buffered output is flushed as-is on close.
- Stream both stdout and stderr through `onData`; kill the child on abort (throw `"aborted"`) and on timeout (throw `"timeout:<secs>"`); return `{ exitCode }` mirroring the local ops contract, with `128 + signal` for signal terminations.
- File transfer: `read`/`edit` use `ssh <target> "cat <path>"` (byte-faithful pipe); `write`/`edit` use `ssh <target> "cat > <path>"` with content on stdin; `mkdir -p` for parent directories; `ls` uses `test -e` / `stat` / `ls -1`; `find` uses remote `fd` when present (auto-installed per D5), else `find`.

### D8: Package rename

Rename `pi-given` → `pi-runat` in `package.json` (name, description, repository URLs), `README.md`, and metadata. The inherited `given-messages` spec and code are left untouched by this change.

## Risks / Trade-offs

- **One ssh process per tool call** (no ControlMaster) → latency and repeated auth per call. Mitigation: rely on key-based auth (documented); user explicitly accepted no ControlMaster.
- **Interactive auth prompts can hang the TUI** → Mitigation: startup check surfaces auth failures early; document that key-based auth is expected.
- **Remote host lacks `rg`/`fd` and the static-binary download fails** (no `curl`/`wget`, GitHub unreachable, unsupported arch) → Mitigation: clear tool error naming the missing tool; user installs manually.
- **`edit` costs two SSH round trips** (read + write) → acceptable latency; correctness preserved by read-modify-write locally.
- **Model passes `~`-prefixed paths** → resolves as a literal `~` directory under `remoteCwd` (edge case, rare). Documented; not handled in v1.
- **Remote grep output format differs from the built-in** → simpler text format; the model needs matches, not the built-in's exact formatting.
- **Remote host lacks `tar`** (essentially never on Linux/macOS) → clear error; install manually.

## Migration Plan

New package; no migration of existing behavior. Rollback: remove the package or simply omit `--runat` (the package is a no-op without it).

## Open Questions

- None that affect specs or approach. Whether the version lookup happens locally via `fetch` or remotely via `curl` is a task-level detail.
