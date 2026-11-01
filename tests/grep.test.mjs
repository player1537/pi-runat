import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createGrepToolDefinition } from "../lib/grep.ts";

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

function makeDeps(handler) {
  const { spawn, calls } = createMockSpawn(handler);
  return { deps: { spawn, fetch: async () => ({ headers: { get: () => null } }) }, calls };
}

const rgAvailable = (entry) =>
  stripMarker(entry.command) === "command -v rg"
    ? { exitCode: 0, stdout: "/usr/bin/rg\n" }
    : undefined;

test("runs remote rg with the pattern and remote working directory", async () => {
  const { deps, calls } = makeDeps((entry) => {
    const found = rgAvailable(entry);
    if (found) return found;
    return { exitCode: 0, stdout: "/srv/app/src/main.ts:3:const x = 1;\n" };
  });
  const tool = createGrepToolDefinition(CTX, deps);
  const result = await tool.execute("1", { pattern: "const x" }, undefined, undefined, undefined);
  assert.equal(result.isError, undefined);
  assert.equal(result.content[0].text, "/srv/app/src/main.ts:3:const x = 1;");
  const rgCall = calls.find((c) => stripMarker(c.command).startsWith("/usr/bin/rg "));
  assert.equal(
    stripMarker(rgCall.command),
    "/usr/bin/rg --line-number --color=never --hidden -- 'const x' '/srv/app'",
  );
});

test("maps ignoreCase, literal, glob, and context flags", async () => {
  const { deps, calls } = makeDeps((entry) => {
    const found = rgAvailable(entry);
    if (found) return found;
    return { exitCode: 0, stdout: "" };
  });
  const tool = createGrepToolDefinition(CTX, deps);
  await tool.execute(
    "1",
    { pattern: "foo", ignoreCase: true, literal: true, glob: "*.ts", context: 2 },
    undefined,
    undefined,
    undefined,
  );
  const rgCall = calls.find((c) => stripMarker(c.command).startsWith("/usr/bin/rg "));
  assert.match(stripMarker(rgCall.command), /--ignore-case/);
  assert.match(stripMarker(rgCall.command), /--fixed-strings/);
  assert.match(stripMarker(rgCall.command), /--glob '\*\.ts'/);
  assert.match(stripMarker(rgCall.command), /-C 2/);
});

test("resolves a relative search path under the remote working directory", async () => {
  const { deps, calls } = makeDeps((entry) => {
    const found = rgAvailable(entry);
    if (found) return found;
    return { exitCode: 0, stdout: "" };
  });
  const tool = createGrepToolDefinition(CTX, deps);
  await tool.execute("1", { pattern: "x", path: "src" }, undefined, undefined, undefined);
  const rgCall = calls.find((c) => stripMarker(c.command).startsWith("/usr/bin/rg "));
  assert.match(stripMarker(rgCall.command), /'\/srv\/app\/src'$/);
});

test("keeps absolute search paths unchanged", async () => {
  const { deps, calls } = makeDeps((entry) => {
    const found = rgAvailable(entry);
    if (found) return found;
    return { exitCode: 0, stdout: "" };
  });
  const tool = createGrepToolDefinition(CTX, deps);
  await tool.execute("1", { pattern: "x", path: "/etc" }, undefined, undefined, undefined);
  const rgCall = calls.find((c) => stripMarker(c.command).startsWith("/usr/bin/rg "));
  assert.match(stripMarker(rgCall.command), /'\/etc'$/);
});

test("reports no matches when rg exits 1", async () => {
  const { deps } = makeDeps((entry) => {
    const found = rgAvailable(entry);
    if (found) return found;
    return { exitCode: 1, stdout: "" };
  });
  const tool = createGrepToolDefinition(CTX, deps);
  const result = await tool.execute("1", { pattern: "nope" }, undefined, undefined, undefined);
  assert.equal(result.content[0].text, "No matches found");
});

test("truncates output to the requested limit", async () => {
  const { deps } = makeDeps((entry) => {
    const found = rgAvailable(entry);
    if (found) return found;
    return { exitCode: 0, stdout: "a\nb\nc\nd\n" };
  });
  const tool = createGrepToolDefinition(CTX, deps);
  const result = await tool.execute("1", { pattern: "x", limit: 2 }, undefined, undefined, undefined);
  assert.equal(result.content[0].text, "a\nb\n\n[Showing first 2 of 4 matches]");
});

test("returns an error when rg is missing and cannot be installed", async () => {
  const { deps } = makeDeps((entry) => {
    if (entry.command === "command -v rg") return { exitCode: 1, stdout: "" };
    return { exitCode: 1, stdout: "tar: command not found" };
  });
  const tool = createGrepToolDefinition(CTX, deps);
  const result = await tool.execute("1", { pattern: "x" }, undefined, undefined, undefined);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /ripgrep \(rg\) is not available/);
});

test("returns an error when rg fails on the remote host", async () => {
  const { deps } = makeDeps((entry) => {
    const found = rgAvailable(entry);
    if (found) return found;
    return { exitCode: 2, stderr: "error: invalid pattern" };
  });
  const tool = createGrepToolDefinition(CTX, deps);
  const result = await tool.execute("1", { pattern: "[" }, undefined, undefined, undefined);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Failed to run ripgrep/);
});
