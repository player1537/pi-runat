import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  createSshBashOperations,
  createSshEditOperations,
  createSshFindOperations,
  createSshLsOperations,
  createSshReadOperations,
  createSshWriteOperations,
  sshExec,
} from "../lib/ssh.ts";

const CTX = {
  target: "server",
  localCwd: "/Users/nebula/src/pi-runat",
  remoteHome: "/home/bob",
  remoteCwd: "/srv/app",
};

/** A fetch that always fails, so tests never touch the real network. */
const failingFetch = async () => {
  throw new Error("offline");
};

/** Build a mock spawn that records calls and lets each handler script a reply. */
function createMockSpawn(handler) {
  const calls = [];
  const spawn = (_cmd, args, _options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    let stdinData = "";
    child.stdin = {
      write: (data) => {
        stdinData += data;
      },
      end() {},
    };
    child.kill = () => child.emit("close", null, "SIGTERM");
    child.pid = 1234;
    const entry = { command: args[1], stdin: () => stdinData };
    calls.push(entry);
    queueMicrotask(() => {
      try {
        const result = handler(entry);
        // Simulate the real remote shell: shell noise, then the marker line,
        // then the command's output. Preserve binary stdout as bytes.
        const markerMatch = entry.command.match(/printf '%s\\n' '([^']+)'/);
        const marker = markerMatch ? markerMatch[1] : null;
        const parts = [];
        if (result.noise) parts.push(Buffer.from(result.noise));
        if (marker) parts.push(Buffer.from(`${marker}\n`));
        if (result.stdout) {
          parts.push(Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout));
        }
        const stdout = parts.length > 0 ? Buffer.concat(parts) : undefined;
        if (stdout) child.stdout.emit("data", stdout);
        if (result.stderr) child.stderr.emit("data", Buffer.from(result.stderr));
        if (!result.hang) child.emit("close", result.exitCode, result.signalCode ?? null);
      } catch (err) {
        child.emit("error", err);
      }
    });
    return child;
  };
  return { spawn, calls };
}

/** Remove the marker prefix from a recorded remote command. */
const stripMarker = (cmd) => cmd.replace(/^printf '%s\\n' '[^']+' && /, "");

test("sshExec runs ssh with the target and remote command", async () => {
  const { spawn, calls } = createMockSpawn(() => ({ exitCode: 0, stdout: "ok\n" }));
  const chunks = [];
  const result = await sshExec("server", "echo ok", { onData: (d) => chunks.push(d) }, { spawn });
  assert.equal(result.exitCode, 0);
  assert.equal(stripMarker(calls[0].command), "echo ok");
  assert.equal(Buffer.concat(chunks).toString(), "ok\n");
});

test("sshExec strips pre-marker shell noise from the stream", async () => {
  const { spawn } = createMockSpawn(() => ({
    exitCode: 0,
    noise: "Transfer starting: 68 files\nsent 2131 bytes\n",
    stdout: "ok\n",
  }));
  const chunks = [];
  await sshExec("server", "echo ok", { onData: (d) => chunks.push(d) }, { spawn });
  assert.equal(Buffer.concat(chunks).toString(), "ok\n");
});

test("sshExec streams stdout and stderr through onData", async () => {
  const { spawn } = createMockSpawn(() => ({ exitCode: 0, stdout: "out", stderr: "err" }));
  const chunks = [];
  await sshExec("server", "cmd", { onData: (d) => chunks.push(d) }, { spawn });
  assert.equal(Buffer.concat(chunks).toString(), "outerr");
});

test("sshExec rejects with 'aborted' when the signal aborts", async () => {
  const { spawn } = createMockSpawn(() => ({ exitCode: 0, hang: true }));
  const controller = new AbortController();
  const promise = sshExec("server", "cmd", { onData: () => {}, signal: controller.signal }, { spawn });
  controller.abort();
  await assert.rejects(promise, /aborted/);
});

test("sshExec rejects with 'timeout:N' on timeout", async () => {
  const { spawn } = createMockSpawn(() => ({ exitCode: 0, hang: true }));
  await assert.rejects(
    sshExec("server", "cmd", { onData: () => {}, timeout: 0.05 }, { spawn }),
    /timeout:0\.05/,
  );
});

test("sshExec maps signal terminations to 128 + signal", async () => {
  const { spawn } = createMockSpawn(() => ({ exitCode: null, signalCode: "SIGKILL" }));
  const result = await sshExec("server", "cmd", { onData: () => {} }, { spawn });
  assert.equal(result.exitCode, 128 + 9);
});

test("sshExec rejects when spawn errors (ssh not found)", async () => {
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = { write() {}, end() {} };
    child.kill = () => {};
    queueMicrotask(() => child.emit("error", new Error("spawn ssh ENOENT")));
    return child;
  };
  await assert.rejects(sshExec("server", "cmd", { onData: () => {} }, { spawn }), /ENOENT/);
});

test("bash ops cd into the remote working directory", async () => {
  const { spawn, calls } = createMockSpawn(() => ({ exitCode: 0, stdout: "pong" }));
  const ops = createSshBashOperations(CTX, { spawn });
  const chunks = [];
  const result = await ops.exec("echo pong", "/local/cwd", { onData: (d) => chunks.push(d) });
  assert.equal(result.exitCode, 0);
  assert.equal(stripMarker(calls[0].command), "cd '/srv/app' && echo pong");
  assert.equal(Buffer.concat(chunks).toString(), "pong");
});

test("bash ops skip cd when the remote working directory is the home", async () => {
  const { spawn, calls } = createMockSpawn(() => ({ exitCode: 0 }));
  const ops = createSshBashOperations(
    { ...CTX, remoteCwd: "/home/bob" },
    { spawn },
  );
  await ops.exec("pwd", "/local/cwd", { onData: () => {} });
  assert.equal(stripMarker(calls[0].command), "pwd");
});

test("read ops fetch remote file bytes with the mapped path", async () => {
  const { spawn, calls } = createMockSpawn(() => ({ exitCode: 0, stdout: "contents" }));
  const ops = createSshReadOperations(CTX, { spawn });
  const buffer = await ops.readFile("/Users/nebula/src/pi-runat/config.json");
  assert.equal(buffer.toString(), "contents");
  assert.equal(stripMarker(calls[0].command), "cat '/srv/app/config.json'");
});

test("read ops access checks remote readability", async () => {
  const { spawn } = createMockSpawn(() => ({ exitCode: 0 }));
  const ops = createSshReadOperations(CTX, { spawn });
  await ops.access("/Users/nebula/src/pi-runat/config.json");
  await assert.rejects(
    (async () => {
      const failing = createMockSpawn(() => ({ exitCode: 1 }));
      await createSshReadOperations(CTX, { spawn: failing.spawn }).access(
        "/Users/nebula/src/pi-runat/config.json",
      );
    })(),
    /not readable/,
  );
});

test("read ops detect image MIME types from fetched bytes", async () => {
  const { spawn } = createMockSpawn(() => ({
    exitCode: 0,
    stdout: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  }));
  const ops = createSshReadOperations(CTX, { spawn });
  const mime = await ops.detectImageMimeType("/Users/nebula/src/pi-runat/img.png");
  assert.equal(mime, "image/png");
});

test("write ops write content to the remote file via stdin", async () => {
  const { spawn, calls } = createMockSpawn(() => ({ exitCode: 0 }));
  const ops = createSshWriteOperations(CTX, { spawn });
  await ops.writeFile("/Users/nebula/src/pi-runat/out.txt", "hello");
  assert.equal(stripMarker(calls[0].command), "cat > '/srv/app/out.txt'");
  assert.equal(calls[0].stdin(), "hello");
});

test("write ops mkdir creates remote directories", async () => {
  const { spawn, calls } = createMockSpawn(() => ({ exitCode: 0 }));
  const ops = createSshWriteOperations(CTX, { spawn });
  await ops.mkdir("/Users/nebula/src/pi-runat/sub");
  assert.equal(stripMarker(calls[0].command), "mkdir -p '/srv/app/sub'");
});

test("edit ops reuse read and write operations", async () => {
  const { spawn, calls } = createMockSpawn((entry) =>
    stripMarker(entry.command).startsWith("cat ") ? { exitCode: 0, stdout: "old" } : { exitCode: 0 },
  );
  const ops = createSshEditOperations(CTX, { spawn });
  const buffer = await ops.readFile("/Users/nebula/src/pi-runat/f.txt");
  assert.equal(buffer.toString(), "old");
  await ops.writeFile("/Users/nebula/src/pi-runat/f.txt", "new");
  assert.equal(stripMarker(calls[1].command), "cat > '/srv/app/f.txt'");
  assert.equal(calls[1].stdin(), "new");
});

test("ls ops exists checks the remote path", async () => {
  const { spawn } = createMockSpawn(() => ({ exitCode: 0 }));
  const ops = createSshLsOperations(CTX, { spawn });
  assert.equal(await ops.exists("/Users/nebula/src/pi-runat"), true);
  const missing = createMockSpawn(() => ({ exitCode: 1 }));
  assert.equal(await createSshLsOperations(CTX, { spawn: missing.spawn }).exists("/x"), false);
});

test("ls ops stat distinguishes directories and files", async () => {
  const { spawn } = createMockSpawn((entry) =>
    entry.command.includes("test -d") ? { exitCode: 0 } : { exitCode: 1 },
  );
  const ops = createSshLsOperations(CTX, { spawn });
  assert.equal((await ops.stat("/Users/nebula/src/pi-runat")).isDirectory(), true);
  const file = createMockSpawn((entry) =>
    entry.command.includes("test -d") ? { exitCode: 1 } : { exitCode: 0 },
  );
  assert.equal(
    (await createSshLsOperations(CTX, { spawn: file.spawn }).stat("/f")).isDirectory(),
    false,
  );
});

test("ls ops stat throws for missing paths", async () => {
  const { spawn } = createMockSpawn(() => ({ exitCode: 1 }));
  const ops = createSshLsOperations(CTX, { spawn });
  await assert.rejects(ops.stat("/Users/nebula/src/pi-runat/nope"), /not found/);
});

test("ls ops readdir lists remote entries", async () => {
  const { spawn, calls } = createMockSpawn(() => ({ exitCode: 0, stdout: "a.txt\nb.txt\n" }));
  const ops = createSshLsOperations(CTX, { spawn });
  const entries = await ops.readdir("/Users/nebula/src/pi-runat");
  assert.deepEqual(entries, ["a.txt", "b.txt"]);
  assert.equal(stripMarker(calls[0].command), "ls -1 '/srv/app'");
});

test("find ops glob uses remote fd when available", async () => {
  const { spawn, calls } = createMockSpawn((entry) => {
    if (stripMarker(entry.command) === "command -v fd") return { exitCode: 0, stdout: "fd\n" };
    return { exitCode: 0, stdout: "src/main.ts\n" };
  });
  const ops = createSshFindOperations(CTX, { spawn, fetch: failingFetch });
  const results = await ops.glob("*.ts", "/Users/nebula/src/pi-runat", {
    ignore: ["**/node_modules/**", "**/.git/**"],
    limit: 100,
  });
  assert.deepEqual(results, ["src/main.ts"]);
  const fdCall = calls.find((c) => c.command.includes("fd --glob"));
  assert.ok(fdCall, "expected an fd invocation");
  assert.match(fdCall.command, /--max-results 100/);
  assert.match(fdCall.command, /--exclude '\*\*\/node_modules\/\*\*'/);
  assert.match(fdCall.command, /-- '\*\.ts' '\/srv\/app'/);
});

test("find ops glob falls back to find when fd is unavailable", async () => {
  const { spawn, calls } = createMockSpawn((entry) => {
    const cmd = stripMarker(entry.command);
    if (cmd === "command -v fd") return { exitCode: 1, stdout: "" };
    if (cmd.startsWith("uname")) return { exitCode: 0, stdout: "Linux\nx86_64\n" };
    if (cmd.includes("find ")) return { exitCode: 0, stdout: "/srv/app/a.ts\n" };
    return { exitCode: 0, stdout: "" };
  });
  const ops = createSshFindOperations(CTX, { spawn, fetch: failingFetch });
  const results = await ops.glob("*.ts", "/Users/nebula/src/pi-runat", {
    ignore: ["**/node_modules/**"],
    limit: 10,
  });
  assert.deepEqual(results, ["/srv/app/a.ts"]);
  const findCall = calls.find((c) => c.command.includes("find "));
  assert.ok(findCall, "expected a find invocation");
  assert.match(findCall.command, /-path '\*\.ts'/);
  assert.match(findCall.command, /head -n 10/);
});
