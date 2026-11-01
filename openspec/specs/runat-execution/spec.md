# runat-execution Specification

## Purpose

Lets a one-off `pi` task run entirely on a remote host: every command and file operation executes over SSH from a chosen remote directory, selected with a single `--runat` flag.

## Requirements

### Requirement: `--runat` flag

The package SHALL register a `--runat` CLI flag that accepts a value of the form `[user@]host[:path/to/directory]`. The host SHALL be required; the user and the path SHALL be optional. A missing or malformed value SHALL fail startup with a clear error.

#### Scenario: Host only
- **WHEN** the user runs `pi --runat server -p '...'` with the package loaded
- **THEN** tool execution targets `server` with no explicit remote directory

#### Scenario: User and host
- **WHEN** the user runs `pi --runat bob@server -p '...'`
- **THEN** tool execution targets `bob@server`

#### Scenario: Host and path
- **WHEN** the user runs `pi --runat server:/srv/app -p '...'`
- **THEN** tool execution targets `server` starting from `/srv/app`

#### Scenario: User, host, and path
- **WHEN** the user runs `pi --runat bob@server:/srv/app -p '...'`
- **THEN** tool execution targets `bob@server` starting from `/srv/app`

#### Scenario: Flag with no value
- **WHEN** the user passes `--runat` without a value
- **THEN** startup fails with a clear error stating that the flag requires a value

#### Scenario: Empty host
- **WHEN** the user passes a value with an empty host, such as `--runat @server` or `--runat :/srv/app`
- **THEN** startup fails with a clear error

#### Scenario: Empty path
- **WHEN** the user passes a value with an empty path, such as `--runat server:`
- **THEN** startup fails with a clear error

### Requirement: Remote tool execution

When `--runat` is present, the `bash`, `read`, `write`, `edit`, `grep`, `find`, and `ls` tools SHALL execute on the remote host instead of the local machine. Each tool call SHALL be carried out over SSH and SHALL return the remote result, including remote error conditions.

#### Scenario: Bash runs remotely
- **WHEN** the model calls `bash` with a command
- **THEN** the command executes on the remote host and its output and exit code are returned

#### Scenario: Read reads a remote file
- **WHEN** the model calls `read` with a path
- **THEN** the file contents are read from the remote host

#### Scenario: Write writes a remote file
- **WHEN** the model calls `write` with a path and content
- **THEN** the file is created or overwritten on the remote host, including any missing parent directories

#### Scenario: Edit edits a remote file
- **WHEN** the model calls `edit` with a path and edits
- **THEN** the edits are applied to the file on the remote host

#### Scenario: Ls lists a remote directory
- **WHEN** the model calls `ls` with a path
- **THEN** the directory entries are listed from the remote host

#### Scenario: Find searches the remote filesystem
- **WHEN** the model calls `find` with a pattern
- **THEN** matching paths are returned from the remote host

#### Scenario: Grep searches remote file contents
- **WHEN** the model calls `grep` with a pattern
- **THEN** matches are returned from the remote host

### Requirement: Remote working directory

Tool execution SHALL start from a remote working directory: the path given in `--runat` when present, otherwise the remote user's home directory. A file path given relative to the working directory SHALL resolve to the same relative path under the remote working directory; an absolute path SHALL be used as-is.

#### Scenario: No path starts at the remote home
- **WHEN** the user runs `pi --runat server -p '...'` and the model calls `bash` with `pwd`
- **THEN** the command reports the remote user's home directory

#### Scenario: Path sets the starting directory
- **WHEN** the user runs `pi --runat server:/srv/app -p '...'` and the model calls `bash` with `pwd`
- **THEN** the command reports `/srv/app`

#### Scenario: Relative path maps under the remote working directory
- **WHEN** the user runs `pi --runat server:/srv/app -p '...'` and the model calls `read` with `config.json`
- **THEN** the file `/srv/app/config.json` is read from the remote host

#### Scenario: Absolute path passes through
- **WHEN** the user runs `pi --runat server:/srv/app -p '...'` and the model calls `read` with `/etc/hosts`
- **THEN** the file `/etc/hosts` is read from the remote host

### Requirement: Startup connectivity check

When `--runat` is present, the package SHALL verify at startup that the target host is reachable and the connection authenticates. A failed check SHALL abort startup with a clear error naming the target.

#### Scenario: Reachable host
- **WHEN** the user runs `pi --runat server -p '...'` and the host is reachable with working authentication
- **THEN** the session starts normally

#### Scenario: Unreachable or unauthenticated host
- **WHEN** the user runs `pi --runat server -p '...'` and the host is unreachable or authentication fails
- **THEN** startup fails with a clear error naming the target

### Requirement: Remote grep with automatic ripgrep install

The `grep` tool SHALL run ripgrep on the remote host. When ripgrep is not installed on the remote host, the package SHALL install it before searching.

#### Scenario: Ripgrep already installed
- **WHEN** the model calls `grep` and `rg` is available on the remote host
- **THEN** the search runs on the remote host without installation

#### Scenario: Ripgrep missing
- **WHEN** the model calls `grep` and `rg` is not available on the remote host
- **THEN** the package installs `rg` on the remote host and then runs the search

### Requirement: User bash consistency

When `--runat` is present, user-initiated bash commands (the `!command` form) SHALL execute on the remote host through the same SSH operations as the model's `bash` tool.

#### Scenario: User bash runs remotely
- **WHEN** the user runs `!pwd` in the TUI with `--runat` present
- **THEN** the command executes on the remote host

### Requirement: No-op without flag

When no `--runat` flag is present, the package SHALL register no tools and no handlers.

#### Scenario: Package loaded without the flag
- **WHEN** the package is loaded and no `--runat` flag is present
- **THEN** the session behaves as if the package were not loaded
