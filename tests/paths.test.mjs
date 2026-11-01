import { test } from "node:test";
import assert from "node:assert/strict";
import { remotePath, resolveRemoteCwd, shellQuote } from "../lib/paths.ts";

const LOCAL_CWD = "/Users/nebula/src/pi-runat";
const REMOTE_CWD = "/srv/app";

test("maps a path under the local cwd to the same relative path under the remote cwd", () => {
  assert.equal(
    remotePath(`${LOCAL_CWD}/config.json`, LOCAL_CWD, REMOTE_CWD),
    "/srv/app/config.json",
  );
});

test("maps nested paths", () => {
  assert.equal(
    remotePath(`${LOCAL_CWD}/src/main.ts`, LOCAL_CWD, REMOTE_CWD),
    "/srv/app/src/main.ts",
  );
});

test("maps the exact local cwd to the remote cwd", () => {
  assert.equal(remotePath(LOCAL_CWD, LOCAL_CWD, REMOTE_CWD), "/srv/app");
});

test("passes absolute paths outside the local cwd through unchanged", () => {
  assert.equal(remotePath("/etc/hosts", LOCAL_CWD, REMOTE_CWD), "/etc/hosts");
});

test("passes paths in a sibling directory through unchanged", () => {
  assert.equal(
    remotePath("/Users/nebula/src/other/file.txt", LOCAL_CWD, REMOTE_CWD),
    "/Users/nebula/src/other/file.txt",
  );
});

test("normalizes dot segments before mapping", () => {
  assert.equal(
    remotePath(`${LOCAL_CWD}/./src/../config.json`, LOCAL_CWD, REMOTE_CWD),
    "/srv/app/config.json",
  );
});

test("resolveRemoteCwd defaults to the remote home", () => {
  assert.equal(resolveRemoteCwd(undefined, "/home/bob"), "/home/bob");
  assert.equal(resolveRemoteCwd("~", "/home/bob"), "/home/bob");
});

test("resolveRemoteCwd expands a leading tilde against the remote home", () => {
  assert.equal(resolveRemoteCwd("~/code", "/home/bob"), "/home/bob/code");
});

test("resolveRemoteCwd keeps absolute paths", () => {
  assert.equal(resolveRemoteCwd("/srv/app", "/home/bob"), "/srv/app");
});

test("resolveRemoteCwd joins relative paths under the remote home", () => {
  assert.equal(resolveRemoteCwd("code/pi-runat", "/home/bob"), "/home/bob/code/pi-runat");
});

test("shellQuote wraps in single quotes", () => {
  assert.equal(shellQuote("/srv/app"), "'/srv/app'");
});

test("shellQuote escapes embedded single quotes", () => {
  assert.equal(shellQuote("it's here"), `'it'\\''s here'`);
});

test("shellQuote handles spaces and metacharacters", () => {
  assert.equal(shellQuote("/path with spaces;$HOME"), `'/path with spaces;$HOME'`);
});
