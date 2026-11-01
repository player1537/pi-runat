import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setupGiven, setupRunat } from "../extensions/index.ts";

function createMockPi({ flags = {} } = {}) {
  const registeredFlags = [];
  const registeredTools = [];
  const handlers = new Map();
  const pi = {
    registerFlag(name, options) {
      registeredFlags.push({ name, options });
    },
    getFlag(name) {
      return flags[name];
    },
    registerTool(tool) {
      registeredTools.push(tool);
    },
    on(event, handler) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(handler);
      return () => {};
    },
  };
  return { pi, registeredFlags, registeredTools, handlers };
}

function invoke(handlers, event, eventData) {
  const list = handlers.get(event) ?? [];
  const results = list.map((handler) => handler(eventData));
  return results.length === 1 ? results[0] : results;
}

/** Mock spawn that answers the startup `pwd` check. */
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

const pwdOk = (entry) =>
  stripMarker(entry.command) === "pwd" ? { exitCode: 0, stdout: "/home/bob\n" } : undefined;

// --- given-messages (inherited from pi-given) ---

test("registers the given flags", () => {
  const { pi, registeredFlags } = createMockPi();
  setupGiven(pi, ["pi"]);
  assert.deepEqual(
    registeredFlags.map((f) => f.name),
    ["given", "given-user-message", "given-assistant-message"],
  );
  assert.equal(registeredFlags[0].options.type, "string");
  assert.equal(registeredFlags[1].options.type, "string");
  assert.equal(registeredFlags[2].options.type, "string");
});

test("no-op when no --given flag is present", () => {
  const { pi, handlers } = createMockPi();
  setupGiven(pi, ["pi", "--offline"]);
  assert.equal(handlers.size, 0);
});

test("registers a context handler that prepends the given messages", () => {
  const { pi, handlers } = createMockPi();
  setupGiven(pi, [
    "pi",
    "--given", "Select a random number",
    "--given", "Okay, I chose 14. Try to guess my number!",
  ]);
  const result = invoke(handlers, "context", {
    messages: [{ role: "user", content: "I think you chose 13, am I right?", timestamp: 1 }],
  });
  assert.equal(result.messages.length, 3);
  assert.equal(result.messages[0].role, "user");
  assert.equal(result.messages[0].content, "Select a random number");
  assert.equal(result.messages[1].role, "assistant");
  assert.equal(result.messages[1].content[0].text, "Okay, I chose 14. Try to guess my number!");
  assert.equal(result.messages[2].role, "user");
  assert.equal(result.messages[2].content, "I think you chose 13, am I right?");
});

test("context handler prepends to an existing conversation", () => {
  const { pi, handlers } = createMockPi();
  setupGiven(pi, ["pi", "--given", "a", "--given", "b"]);
  const result = invoke(handlers, "context", {
    messages: [
      { role: "user", content: "prompt", timestamp: 1 },
      { role: "assistant", content: [{ type: "text", text: "reply" }], timestamp: 2 },
    ],
  });
  assert.deepEqual(
    result.messages.map((m) => m.content),
    ["a", [{ type: "text", text: "b" }], "prompt", [{ type: "text", text: "reply" }]],
  );
});

test("fails startup on an odd number of --given messages", () => {
  const { pi } = createMockPi();
  assert.throws(
    () => setupGiven(pi, ["pi", "--given", "a"]),
    /even number of --given messages/,
  );
});

test("fails startup when a forced type conflicts with the inferred type", () => {
  const { pi } = createMockPi();
  assert.throws(
    () => setupGiven(pi, ["pi", "--given", "a", "--given-user-message", "b"]),
    /--given-user-message at position 2 conflicts with the assistant message/,
  );
});

test("fails startup when a flag has no value", () => {
  const { pi } = createMockPi();
  assert.throws(
    () => setupGiven(pi, ["pi", "--given"]),
    /--given requires a value/,
  );
});

test("falls back to getFlag values when argv has no given flags", () => {
  const { pi, handlers } = createMockPi({
    flags: {
      "given-user-message": "Select a random number",
      "given-assistant-message": "Okay, I chose 14. Try to guess my number!",
    },
  });
  setupGiven(pi, ["pi"]);
  const result = invoke(handlers, "context", { messages: [] });
  assert.equal(result.messages.length, 2);
  assert.equal(result.messages[0].role, "user");
  assert.equal(result.messages[1].role, "assistant");
});

test("argv scanning wins over the fallback", () => {
  const { pi, handlers } = createMockPi({
    flags: { "given-user-message": "fallback" },
  });
  setupGiven(pi, ["pi", "--given", "a", "--given", "b"]);
  const result = invoke(handlers, "context", { messages: [] });
  assert.equal(result.messages[0].content, "a");
  assert.equal(result.messages[1].content[0].text, "b");
});

// --- runat ---

test("registers the --runat flag", async () => {
  const { pi, registeredFlags } = createMockPi();
  await setupRunat(pi, ["pi"], { spawn: createMockSpawn(pwdOk).spawn });
  assert.ok(registeredFlags.some((f) => f.name === "runat"));
  const flag = registeredFlags.find((f) => f.name === "runat");
  assert.equal(flag.options.type, "string");
});

test("no-op without --runat: no tools, no handlers, no ssh", async () => {
  const { pi, registeredTools, handlers } = createMockPi();
  const { spawn, calls } = createMockSpawn(pwdOk);
  await setupRunat(pi, ["pi", "--offline"], { spawn });
  assert.equal(registeredTools.length, 0);
  assert.equal(handlers.size, 0);
  assert.equal(calls.length, 0);
});

test("registers all seven tools and the user_bash handler with --runat", async () => {
  const { pi, registeredTools, handlers } = createMockPi();
  const { spawn, calls } = createMockSpawn(pwdOk);
  await setupRunat(pi, ["pi", "--runat", "server:/srv/app"], { spawn });
  assert.deepEqual(
    registeredTools.map((t) => t.name).sort(),
    ["bash", "edit", "find", "grep", "ls", "read", "write"],
  );
  assert.ok(handlers.has("user_bash"));
  assert.equal(calls.length, 1);
  assert.equal(stripMarker(calls[0].command), "pwd");
});

test("resolves the remote working directory from the --runat path", async () => {
  const { pi, registeredTools } = createMockPi();
  const { spawn, calls } = createMockSpawn(pwdOk);
  await setupRunat(pi, ["pi", "--runat", "server:~/code"], { spawn });
  assert.equal(stripMarker(calls[0].command), "pwd");
  // The bash tool's operations cd into the resolved remote cwd.
  const bash = registeredTools.find((t) => t.name === "bash");
  assert.ok(bash);
});

test("fails startup with a clear error when the host is unreachable", async () => {
  const { pi } = createMockPi();
  const { spawn } = createMockSpawn(() => ({ exitCode: 255, stderr: "Connection refused" }));
  await assert.rejects(
    setupRunat(pi, ["pi", "--runat", "server"], { spawn }),
    (err) => {
      assert.equal(err.name, "RunatError");
      assert.match(err.message, /Cannot connect to server/);
      assert.match(err.message, /Connection refused/);
      return true;
    },
  );
});

test("fails startup when the remote home cannot be determined", async () => {
  const { pi } = createMockPi();
  const { spawn } = createMockSpawn(() => ({ exitCode: 0, stdout: "" }));
  await assert.rejects(
    setupRunat(pi, ["pi", "--runat", "server"], { spawn }),
    /Cannot determine the remote home directory for server/,
  );
});

test("fails startup on a malformed --runat value", async () => {
  const { pi } = createMockPi();
  const { spawn } = createMockSpawn(pwdOk);
  await assert.rejects(setupRunat(pi, ["pi", "--runat", "server:"], { spawn }), /requires a path/);
});

test("fails startup when --runat has no value", async () => {
  const { pi } = createMockPi();
  const { spawn } = createMockSpawn(pwdOk);
  await assert.rejects(setupRunat(pi, ["pi", "--runat"], { spawn }), /--runat requires a value/);
});

test("falls back to getFlag when argv has no --runat", async () => {
  const { pi, registeredTools } = createMockPi({ flags: { runat: "server" } });
  const { spawn, calls } = createMockSpawn(pwdOk);
  await setupRunat(pi, ["pi"], { spawn });
  assert.equal(registeredTools.length, 7);
  assert.equal(stripMarker(calls[0].command), "pwd");
});
