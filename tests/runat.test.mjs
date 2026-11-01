import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRunat, RunatError, targetString } from "../lib/runat.ts";

test("parses a host-only value", () => {
  assert.deepEqual(parseRunat("server"), { host: "server" });
});

test("parses user@host", () => {
  assert.deepEqual(parseRunat("bob@server"), { user: "bob", host: "server" });
});

test("parses host:path", () => {
  assert.deepEqual(parseRunat("server:/srv/app"), { host: "server", path: "/srv/app" });
});

test("parses user@host:path", () => {
  assert.deepEqual(parseRunat("bob@server:/srv/app"), {
    user: "bob",
    host: "server",
    path: "/srv/app",
  });
});

test("parses a relative path", () => {
  assert.deepEqual(parseRunat("server:code/pi-runat"), {
    host: "server",
    path: "code/pi-runat",
  });
});

test("parses a tilde path", () => {
  assert.deepEqual(parseRunat("server:~/code"), { host: "server", path: "~/code" });
});

test("parses a bracketed IPv6 host", () => {
  assert.deepEqual(parseRunat("[::1]:/srv/app"), { host: "::1", path: "/srv/app" });
  assert.deepEqual(parseRunat("[::1]"), { host: "::1" });
});

test("throws on an empty value", () => {
  assert.throws(() => parseRunat(""), (err) => {
    assert.ok(err instanceof RunatError);
    assert.equal(err.message, "--runat requires a value");
    return true;
  });
});

test("throws on an empty user", () => {
  assert.throws(() => parseRunat("@server"), (err) => {
    assert.ok(err instanceof RunatError);
    assert.equal(err.message, "--runat requires a user before '@'");
    return true;
  });
});

test("throws on an empty host", () => {
  assert.throws(() => parseRunat(":/srv/app"), (err) => {
    assert.ok(err instanceof RunatError);
    assert.equal(err.message, "--runat requires a host");
    return true;
  });
});

test("throws on an empty path", () => {
  assert.throws(() => parseRunat("server:"), (err) => {
    assert.ok(err instanceof RunatError);
    assert.equal(err.message, "--runat requires a path after ':'");
    return true;
  });
});

test("throws on an unterminated IPv6 bracket", () => {
  assert.throws(() => parseRunat("[::1"), /unterminated/);
});

test("targetString renders user@host and host", () => {
  assert.equal(targetString({ host: "server" }), "server");
  assert.equal(targetString({ user: "bob", host: "server" }), "bob@server");
});
