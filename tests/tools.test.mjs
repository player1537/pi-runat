import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { ensureRemoteTool } from "../lib/tools.ts";

const CTX = {
  target: "server",
  localCwd: "/Users/nebula/src/pi-runat",
  remoteHome: "/home/bob",
  remoteCwd: "/srv/app",
};

function createMockSpawn(handler) {
  const calls = [];
  const spawn = (_cmd, args, _options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = { write() {}, end() {} };
    child.kill = () => child.emit("close", null, "SIGTERM");
    child.pid = 1234;
    const entry = { command: args[1] };
    calls.push(entry);
    queueMicrotask(() => {
      try {
        const result = handler(entry);
        const markerMatch = entry.command.match(/printf '%s\\n' '([^']+)'/);
        const marker = markerMatch ? markerMatch[1] : null;
        const stdout = marker ? `${marker}\n${result.stdout ?? ""}` : result.stdout;
        if (stdout) child.stdout.emit("data", Buffer.from(stdout));
        if (result.stderr) child.stderr.emit("data", Buffer.from(result.stderr));
        child.emit("close", result.exitCode, null);
      } catch (err) {
        child.emit("error", err);
      }
    });
    return child;
  };
  return { spawn, calls };
}

const stripMarker = (cmd) => cmd.replace(/^printf '%s\\n' '[^']+' && /, "");

function redirectFetch(location) {
  return async () => ({
    headers: { get: (name) => (name === "location" ? location : null) },
  });
}

test("returns the existing tool when already on the remote PATH", async () => {
  const { spawn, calls } = createMockSpawn(() => ({ exitCode: 0, stdout: "/usr/bin/rg\n" }));
  const result = await ensureRemoteTool(CTX, "rg", { spawn, fetch: redirectFetch(null) });
  assert.equal(result, "/usr/bin/rg");
  assert.equal(calls.length, 1);
  assert.equal(stripMarker(calls[0].command), "command -v rg");
});

test("installs rg via the static binary when missing", async () => {
  const { spawn, calls } = createMockSpawn((entry) => {
    const cmd = stripMarker(entry.command);
    if (cmd === "command -v rg") return { exitCode: 1, stdout: "" };
    if (cmd.startsWith("uname")) return { exitCode: 0, stdout: "Linux\nx86_64\n" };
    return { exitCode: 0, stdout: "" };
  });
  const fetch = redirectFetch("https://github.com/BurntSushi/ripgrep/releases/tag/14.1.1");
  const result = await ensureRemoteTool(CTX, "rg", { spawn, fetch });
  assert.equal(result, "~/.local/bin/rg");
  const install = calls.find((c) => c.command.includes("curl -fsSL"));
  assert.ok(install, "expected an install script");
  assert.match(install.command, /ripgrep-14\.1\.1-x86_64-unknown-linux-musl\.tar\.gz/);
  assert.match(install.command, /cp 'ripgrep-14\.1\.1-x86_64-unknown-linux-musl'\/rg ~\/\.local\/bin\/rg/);
  assert.match(install.command, /chmod 755 ~\/\.local\/bin\/rg/);
});

test("installs fd with the v tag prefix and darwin asset", async () => {
  const { spawn, calls } = createMockSpawn((entry) => {
    const cmd = stripMarker(entry.command);
    if (cmd === "command -v fd") return { exitCode: 1, stdout: "" };
    if (cmd.startsWith("uname")) return { exitCode: 0, stdout: "Darwin\narm64\n" };
    return { exitCode: 0, stdout: "" };
  });
  const fetch = redirectFetch("https://github.com/sharkdp/fd/releases/tag/v10.2.0");
  const result = await ensureRemoteTool(CTX, "fd", { spawn, fetch });
  assert.equal(result, "~/.local/bin/fd");
  const install = calls.find((c) => c.command.includes("curl -fsSL"));
  assert.match(install.command, /releases\/download\/v10\.2\.0\/fd-v10\.2\.0-aarch64-apple-darwin\.tar\.gz/);
});

test("pins fd on darwin/x64 without a version lookup", async () => {
  const { spawn, calls } = createMockSpawn((entry) => {
    const cmd = stripMarker(entry.command);
    if (cmd === "command -v fd") return { exitCode: 1, stdout: "" };
    if (cmd.startsWith("uname")) return { exitCode: 0, stdout: "Darwin\nx86_64\n" };
    return { exitCode: 0, stdout: "" };
  });
  const fetch = redirectFetch("https://github.com/sharkdp/fd/releases/tag/v99.0.0");
  const result = await ensureRemoteTool(CTX, "fd", { spawn, fetch });
  assert.equal(result, "~/.local/bin/fd");
  const install = calls.find((c) => c.command.includes("curl -fsSL"));
  assert.match(install.command, /fd-v10\.3\.0-x86_64-apple-darwin\.tar\.gz/);
});

test("returns undefined when the version lookup fails", async () => {
  const { spawn } = createMockSpawn((entry) => {
    const cmd = stripMarker(entry.command);
    if (cmd === "command -v rg") return { exitCode: 1, stdout: "" };
    if (cmd.startsWith("uname")) return { exitCode: 0, stdout: "Linux\nx86_64\n" };
    return { exitCode: 0, stdout: "" };
  });
  const fetch = async () => {
    throw new Error("offline");
  };
  const result = await ensureRemoteTool(CTX, "rg", { spawn, fetch });
  assert.equal(result, undefined);
});

test("returns undefined for unsupported architectures", async () => {
  const { spawn } = createMockSpawn((entry) => {
    const cmd = stripMarker(entry.command);
    if (cmd === "command -v rg") return { exitCode: 1, stdout: "" };
    if (cmd.startsWith("uname")) return { exitCode: 0, stdout: "Linux\nriscv64\n" };
    return { exitCode: 0, stdout: "" };
  });
  const fetch = redirectFetch("https://github.com/BurntSushi/ripgrep/releases/tag/14.1.1");
  const result = await ensureRemoteTool(CTX, "rg", { spawn, fetch });
  assert.equal(result, undefined);
});

test("returns undefined when the install script fails", async () => {
  const { spawn } = createMockSpawn((entry) => {
    const cmd = stripMarker(entry.command);
    if (cmd === "command -v rg") return { exitCode: 1, stdout: "" };
    if (cmd.startsWith("uname")) return { exitCode: 0, stdout: "Linux\nx86_64\n" };
    return { exitCode: 1, stdout: "tar: command not found" };
  });
  const fetch = redirectFetch("https://github.com/BurntSushi/ripgrep/releases/tag/14.1.1");
  const result = await ensureRemoteTool(CTX, "rg", { spawn, fetch });
  assert.equal(result, undefined);
});
