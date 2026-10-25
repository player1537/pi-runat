import { test } from "node:test";
import assert from "node:assert/strict";
import { GivenError, resolveGivenMessages, toAgentMessages } from "../lib/messages.ts";

test("alternates user/assistant starting with a user message", () => {
  const resolved = resolveGivenMessages([{ text: "a" }, { text: "b" }, { text: "c" }, { text: "d" }]);
  assert.deepEqual(resolved, [
    { text: "a", type: "user" },
    { text: "b", type: "assistant" },
    { text: "c", type: "user" },
    { text: "d", type: "assistant" },
  ]);
});

test("accepts an even number of messages", () => {
  assert.equal(resolveGivenMessages([{ text: "a" }, { text: "b" }]).length, 2);
});

test("rejects an odd number of messages", () => {
  assert.throws(() => resolveGivenMessages([{ text: "a" }]), (err) => {
    assert.ok(err instanceof GivenError);
    assert.match(err.message, /even number of --given messages/);
    return true;
  });
});

test("accepts forced types that match the inferred alternation", () => {
  const resolved = resolveGivenMessages([
    { text: "a", forcedType: "user" },
    { text: "b", forcedType: "assistant" },
  ]);
  assert.deepEqual(resolved, [
    { text: "a", type: "user" },
    { text: "b", type: "assistant" },
  ]);
});

test("rejects a forced user type at an assistant position", () => {
  assert.throws(
    () => resolveGivenMessages([{ text: "a" }, { text: "b", forcedType: "user" }]),
    (err) => {
      assert.ok(err instanceof GivenError);
      assert.match(
        err.message,
        /--given-user-message at position 2 conflicts with the assistant message inferred at that position/,
      );
      return true;
    },
  );
});

test("rejects a forced assistant type at a user position", () => {
  assert.throws(
    () => resolveGivenMessages([{ text: "a", forcedType: "assistant" }, { text: "b" }]),
    (err) => {
      assert.ok(err instanceof GivenError);
      assert.match(
        err.message,
        /--given-assistant-message at position 1 conflicts with the user message inferred at that position/,
      );
      return true;
    },
  );
});

test("toAgentMessages builds user and assistant AgentMessages", () => {
  const messages = toAgentMessages([
    { text: "a", type: "user" },
    { text: "b", type: "assistant" },
  ]);
  assert.equal(messages[0].role, "user");
  assert.equal(messages[0].content, "a");
  assert.equal(messages[1].role, "assistant");
  assert.deepEqual(messages[1].content, [{ type: "text", text: "b" }]);
  assert.equal(messages[1].stopReason, "stop");
  assert.equal(typeof messages[0].timestamp, "number");
  assert.equal(typeof messages[1].timestamp, "number");
});