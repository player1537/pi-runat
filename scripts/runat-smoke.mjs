// One-off manual smoke: exercises the SSH operations against a real host.
import { createSshBashOperations, createSshReadOperations, createSshWriteOperations } from "../lib/ssh.ts";
import { createGrepToolDefinition } from "../lib/grep.ts";

const target = process.argv[2] ?? "mediocreatbest";
const remoteHome = process.argv[3] ?? "/home/mediocreatbest";
const ctx = {
  target,
  localCwd: process.cwd(),
  remoteHome,
  remoteCwd: remoteHome,
};
const write = createSshWriteOperations(ctx);
const read = createSshReadOperations(ctx);
const bash = createSshBashOperations(ctx);
const grep = createGrepToolDefinition(ctx);

const remotePath = `${remoteHome}/.pi-runat-smoke.txt`;

await write.writeFile(remotePath, "hello from pi-runat\nline two\n");
console.log("write: ok");

const buf = await read.readFile(remotePath);
console.log("read:", JSON.stringify(buf.toString()));

const result = await grep.execute("1", { pattern: "pi-runat" }, undefined, undefined, undefined);
console.log("grep:", JSON.stringify(result.content[0].text));

const chunks = [];
const r = await bash.exec("pwd", process.cwd(), { onData: (d) => chunks.push(d) });
console.log("bash pwd:", JSON.stringify(Buffer.concat(chunks).toString().trim()), "exit:", r.exitCode);

await bash.exec(`rm -f ${remotePath}`, process.cwd(), { onData: () => {} });
console.log("cleanup: ok");
