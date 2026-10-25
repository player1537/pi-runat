import { test } from "node:test";
import assert from "node:assert/strict";
import { setupGiven } from "../extensions/index.ts";

function createMockPi({ flags = {} } = {}) {
  const registeredFlags = [];
  const handlers = new Map();
  const pi = {
    registerFlag(name, options) {
      registeredFlags.push({ name, options });
    },
    getFlag(name) {
      return flags[name];
    },
    on(event, handler) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(handler);
      return () => {};
    },
  };
  return { pi, registeredFlags, handlers };
}

function invoke(handlers, event, eventData) {
  const list = handlers.get(event) ?? [];
  const results = list.map((handler) => handler(eventData));
  return results.length === 1 ? results[0] : results;
}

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