## 1. Package rename

- [ ] 1.1 Rename `package.json` metadata (name `pi-runat`, description, repository/bugs/homepage URLs, keywords) and verify `npm run typecheck` passes
- [ ] 1.2 Update `README.md` (title, tagline, install/quick-start commands, links) and verify `npm run pack:check` succeeds

## 2. Flag parsing

- [ ] 2.1 Implement `lib/runat.ts` `parseRunat(value)` returning `{ user?, host, path? }` and throwing `RunatError` on missing value, empty host, or empty path; verify `tests/runat.test.mjs` covers host-only, `user@host`, `host:path`, `user@host:path`, and all error cases
- [ ] 2.2 Implement `lib/paths.ts` `remotePath(localPath, localCwd, remoteCwd)` applying the mapping rule (local-cwd prefix re-rooted under `remoteCwd`, absolute paths pass through) and `shellQuote()`; verify unit tests cover prefix stripping, exact-cwd match, absolute pass-through, and quoting of spaces/single quotes

## 3. SSH operations

- [ ] 3.1 Implement the shared `ssh` spawn helper (`spawn("ssh", [target, remoteCommand])`, stream stdout+stderr via `onData`, kill on abort throwing `"aborted"`, kill on timeout throwing `"timeout:<secs>"`, return `{ exitCode }` with `128 + signal` for signal terminations) and verify with mocked-spawn tests
- [ ] 3.2 Implement `BashOperations.exec` (`cd <quoted remoteCwd> && command`, or bare command when remoteCwd is the home) and verify command-construction tests
- [ ] 3.3 Implement `ReadOperations` (`readFile` via `cat`, `access` via `test -r`, local MIME sniffing on fetched bytes) and verify tests
- [ ] 3.4 Implement `WriteOperations` (`writeFile` via `cat >` with content on stdin, `mkdir` via `mkdir -p`) and verify tests
- [ ] 3.5 Implement `EditOperations` (reuse read/write operations) and verify tests
- [ ] 3.6 Implement `LsOperations` (`exists` via `test -e`, `stat`, `readdir` via `ls -1`) and verify tests
- [ ] 3.7 Implement `FindOperations` (`exists`, `glob` via remote `fd` when present, auto-installed per 4.2, else `find`, honoring the ignore list and limit) and verify tests

## 4. Custom grep tool

- [ ] 4.1 Implement the custom `grep` `ToolDefinition` (typebox schema mirroring the built-in: `pattern`, `path`, `glob`, `ignoreCase`, `literal`, `context`, `limit`) whose `execute` runs remote `rg --line-number --color=never ...` and returns truncated `path:line:content` text; verify unit tests cover flag mapping and output formatting
- [ ] 4.2 Implement remote `rg`/`fd` auto-install replicating the built-in static-binary mechanism: check `command -v <tool>` remotely, detect remote platform/arch via `uname`, resolve the latest release via the GitHub `releases/latest` redirect, download the `unknown-linux-musl` tarball with `curl` (fallback `wget`), extract with `tar`, install to `~/.local/bin/<tool>` with `chmod 755`; clear tool error if download fails; verify tests cover the present and missing cases

## 5. Extension wiring

- [ ] 5.1 Register the `--runat` flag and parse it (argv scan with `getFlag` fallback); no-op with no handlers or tools when absent; verify `tests/extension.test.mjs` with the mock `pi` API
- [ ] 5.2 Run the startup connectivity check (`ssh <target> "pwd"`), resolve `remoteCwd` (path with `~/` expansion and relative join, else remote home), and fail startup with a clear error naming the target on failure; verify tests cover success and failure
- [ ] 5.3 Register all seven tool definitions (`bash`, `read`, `write`, `edit`, `grep`, `find`, `ls`) with the SSH operations and verify registration tests
- [ ] 5.4 Register the `user_bash` handler returning `{ operations }` and verify it is registered only when `--runat` is present

## 6. Validation

- [ ] 6.1 Run `npm run ci` (typecheck, unit tests, smoke, pack check) and verify everything passes
- [ ] 6.2 Manual smoke test `pi -e . --runat <host> -p 'pwd'` and a read/write/grep round trip against a real host, verifying output reflects the remote machine
