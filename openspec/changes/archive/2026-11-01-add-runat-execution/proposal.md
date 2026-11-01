## Why

One-off `pi` tasks sometimes need to run against a remote host: the commands, file reads, edits, and searches should execute on that host, starting from a chosen directory. `pi-runat` makes this a single flag — `--runat [user@]host[:path/to/directory]` — with no sandboxing and no connection multiplexing: every tool call is a plain `ssh ... "command goes here"`.

## What Changes

- Add a `--runat [user@]host[:path/to/directory]` CLI flag to the `pi-runat` package. The host is required; `user@` and `:path` are optional. With no path, commands start from the remote user's home directory.
- Route **all** standard tools over SSH when the flag is present: `bash`, `read`, `write`, `edit`, `grep`, `find`, and `ls`. File paths given relative to the working directory map to the same relative path under the remote working directory; absolute paths pass through unchanged.
- Perform a startup connectivity check (`ssh <target> "pwd"`) that fails fast with a clear error and resolves the remote home directory for the default working directory.
- Implement `grep` as a custom tool that runs `rg` on the remote host, auto-installing `rg` on the remote host when it is missing.
- Route user-initiated bash (`!command` in the TUI) through the same SSH operations for consistency.
- Rename the package from `pi-given` to `pi-runat` (package.json, README, metadata).
- No-op when `--runat` is absent: the session behaves exactly as if the package were not loaded.

## Capabilities

### New Capabilities
- `runat-execution`: The `--runat` flag, remote routing of all standard tools over SSH, remote working directory resolution, startup connectivity check, and remote `rg` for grep.

### Modified Capabilities
<!-- None. The inherited `given-messages` spec describes pi-given behavior and is not changed by this work. -->

## Impact

- `extensions/index.ts`: register the `--runat` flag, run the startup check, register the seven tool definitions and the `user_bash` handler.
- `lib/`: new modules for flag parsing, SSH operations, and path mapping.
- `tests/`: unit tests for parsing, path mapping, command construction, and extension setup with a mock `pi` API.
- `package.json`: rename to `pi-runat`; add `typebox` as a direct dependency (already present transitively at 1.3.27) for the custom grep tool schema.
- `README.md`, `openspec/`: package rename and new `runat-execution` spec.
- Depends on the tool definition factories and operations interfaces exported by `@earendil-works/pi-coding-agent` (`createBashToolDefinition`, `createReadToolDefinition`, etc.).
