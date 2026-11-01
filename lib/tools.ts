/**
 * Ensures `rg` or `fd` is available on the remote host, replicating the
 * built-in's static-binary download mechanism: resolve the latest release via
 * the GitHub `releases/latest` redirect, download the `unknown-linux-musl`
 * tarball (statically linked, distro-agnostic), extract, and install to
 * `~/.local/bin`. Installed binaries persist across sessions.
 */

import { spawn } from "node:child_process";
import type { SshContext, SshDeps } from "./ssh.ts";
import { sshCollect, sshExec } from "./ssh.ts";
import { shellQuote } from "./paths.ts";

export type RemoteTool = "rg" | "fd";

interface ToolConfig {
  repo: string;
  binaryName: string;
  tagPrefix: string;
}

const TOOL_CONFIG: Record<RemoteTool, ToolConfig> = {
  rg: { repo: "BurntSushi/ripgrep", binaryName: "rg", tagPrefix: "" },
  fd: { repo: "sharkdp/fd", binaryName: "fd", tagPrefix: "v" },
};

/**
 * Ensure a tool is available on the remote host.
 *
 * Returns the command to invoke it (a `command -v` result, or
 * `~/.local/bin/<tool>` after installing), or undefined when it could not be
 * found or installed.
 */
export async function ensureRemoteTool(
  ctx: SshContext,
  tool: RemoteTool,
  deps: SshDeps = { spawn },
): Promise<string | undefined> {
  const config = TOOL_CONFIG[tool];
  const which = await sshCollect(ctx.target, `command -v ${tool}`, {}, deps);
  const found = which.output.trim().split("\n")[0];
  if (which.exitCode === 0 && found.length > 0) {
    return found;
  }
  const version = await resolveLatestVersion(ctx, config, deps);
  if (version === undefined) {
    return undefined;
  }
  const asset = await assetNameForHost(ctx, tool, version, deps);
  if (asset === undefined) {
    return undefined;
  }
  const url = `https://github.com/${config.repo}/releases/download/${config.tagPrefix}${version}/${asset}`;
  const extractedDir = asset.replace(/\.(tar\.gz|zip)$/, "");
  const script = [
    "mkdir -p ~/.local/bin",
    "cd /tmp",
    `(curl -fsSL -o ${tool}.tar.gz ${shellQuote(url)} || wget -q -O ${tool}.tar.gz ${shellQuote(url)})`,
    `tar xzf ${tool}.tar.gz`,
    `cp ${shellQuote(extractedDir)}/${config.binaryName} ~/.local/bin/${config.binaryName}`,
    `chmod 755 ~/.local/bin/${config.binaryName}`,
    `rm -rf ${shellQuote(tool + ".tar.gz")} ${shellQuote(extractedDir)}`,
  ].join(" && ");
  const result = await sshExec(ctx.target, script, { onData: () => {} }, deps);
  if (result.exitCode !== 0) {
    return undefined;
  }
  return `~/.local/bin/${config.binaryName}`;
}

async function resolveLatestVersion(
  ctx: SshContext,
  config: ToolConfig,
  deps: SshDeps,
): Promise<string | undefined> {
  // fd is pinned on darwin/x64 (newer releases dropped those assets), matching
  // the built-in's pin.
  const uname = await sshCollect(ctx.target, "uname -s; uname -m", {}, deps);
  const [sys, machine] = uname.output.trim().split("\n");
  if (config.binaryName === "fd" && sys === "Darwin" && machine === "x86_64") {
    return "10.3.0";
  }
  const fetchFn = deps.fetch ?? fetch;
  try {
    const response = await fetchFn(`https://github.com/${config.repo}/releases/latest`, {
      headers: { "User-Agent": "pi-runat" },
      redirect: "manual",
    });
    const location = response.headers.get("location");
    if (location === null || !location.includes("/releases/tag/")) {
      return undefined;
    }
    const tag = new URL(location, "https://github.com").pathname.split("/").pop();
    if (tag === undefined) {
      return undefined;
    }
    return decodeURIComponent(tag).replace(/^v/, "");
  } catch {
    return undefined;
  }
}

async function assetNameForHost(
  ctx: SshContext,
  tool: RemoteTool,
  version: string,
  deps: SshDeps,
): Promise<string | undefined> {
  const uname = await sshCollect(ctx.target, "uname -s; uname -m", {}, deps);
  const [sys, machine] = uname.output.trim().split("\n");
  const arch = machine === "arm64" ? "aarch64" : machine === "x86_64" ? "x86_64" : undefined;
  if (arch === undefined) {
    return undefined;
  }
  const prefix = tool === "rg" ? `ripgrep-${version}` : `fd-v${version}`;
  if (sys === "Linux") {
    return `${prefix}-${arch}-unknown-linux-musl.tar.gz`;
  }
  if (sys === "Darwin") {
    return `${prefix}-${arch}-apple-darwin.tar.gz`;
  }
  return undefined;
}
