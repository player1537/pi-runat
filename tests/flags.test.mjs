import { test } from "node:test";
import assert from "node:assert/strict";
import { collectGivenFlags, FlagError } from "../lib/flags.ts";

test("collects a single --given flag with a space-separated value", () => {
  const argv = ["pi", "--given", "Select a random number"];
  assert.deepEqual(collectGivenFlags(argv, {}), [{ text: "Select a random number" }]);
});

test("collects repeated --given flags in order", () => {
  const argv = ["pi", "--given", "a", "--given", "b"];
  assert.deepEqual(collectGivenFlags(argv, {}), [{ text: "a" }, { text: "b" }]);
});

test("collects the --given=value form", () => {
  const argv = ["pi", "--given=a"];
  assert.deepEqual(collectGivenFlags(argv, {}), [{ text: "a" }]);
});

test("collects mixed space and equals forms", () => {
  const argv = ["pi", "--given", "a", "--given=b"];
  assert.deepEqual(collectGivenFlags(argv, {}), [{ text: "a" }, { text: "b" }]);
});

test("collects --given-user-message and --given-assistant-message with forced types", () => {
  const argv = ["pi", "--given-user-message", "a", "--given-assistant-message", "b"];
  assert.deepEqual(collectGivenFlags(argv, {}), [
    { text: "a", forcedType: "user" },
    { text: "b", forcedType: "assistant" },
  ]);
});

test("preserves order across all three flag types", () => {
  const argv = [
    "pi",
    "--given", "a",
    "--given-user-message", "b",
    "--given-assistant-message", "c",
    "--given", "d",
  ];
  assert.deepEqual(collectGivenFlags(argv, {}), [
    { text: "a" },
    { text: "b", forcedType: "user" },
    { text: "c", forcedType: "assistant" },
    { text: "d" },
  ]);
});

test("ignores unrelated flags", () => {
  const argv = ["pi", "--mode", "rpc", "-p", "hello", "--offline"];
  assert.deepEqual(collectGivenFlags(argv, {}), []);
});

test("falls back to getFlag values when argv has no given flags", () => {
  const argv = ["pi", "--offline"];
  assert.deepEqual(collectGivenFlags(argv, { given: "a" }), [{ text: "a" }]);
  assert.deepEqual(collectGivenFlags(argv, { user: "a", assistant: "b" }), [
    { text: "a", forcedType: "user" },
    { text: "b", forcedType: "assistant" },
  ]);
});

test("argv scanning wins over the fallback", () => {
  const argv = ["pi", "--given", "a"];
  assert.deepEqual(collectGivenFlags(argv, { given: "b" }), [{ text: "a" }]);
});

test("ignores empty fallbacks", () => {
  assert.deepEqual(collectGivenFlags(["pi"], { given: "" }), []);
  assert.deepEqual(collectGivenFlags(["pi"], {}), []);
});

test("throws when --given has no value", () => {
  assert.throws(() => collectGivenFlags(["pi", "--given"], {}), (err) => {
    assert.ok(err instanceof FlagError);
    assert.equal(err.message, "--given requires a value");
    return true;
  });
});

test("throws when --given is followed by another flag", () => {
  assert.throws(
    () => collectGivenFlags(["pi", "--given", "--offline"], {}),
    (err) => {
      assert.ok(err instanceof FlagError);
      assert.equal(err.message, "--given requires a value");
      return true;
    },
  );
});

test("throws when --given= has an empty value", () => {
  assert.throws(() => collectGivenFlags(["pi", "--given="], {}), (err) => {
    assert.ok(err instanceof FlagError);
    assert.equal(err.message, "--given requires a value");
    return true;
  });
});

test("throws when --given-assistant-message has no value", () => {
  assert.throws(
    () => collectGivenFlags(["pi", "--given-assistant-message"], {}),
    (err) => {
      assert.ok(err instanceof FlagError);
      assert.equal(err.message, "--given-assistant-message requires a value");
      return true;
    },
  );
});