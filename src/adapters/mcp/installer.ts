/**
 * MCP installer — write/remove server entries in client configs.
 *
 * Three backends:
 *  - file-based clients (cursor, windsurf): read JSON, merge mcpServers, write back
 *  - command-based clients (claude-code, vscode): spawn CLI subprocess
 *  - toml-based clients (codex): read ~/.codex/config.toml, upsert [mcp_servers.NAME] tables
 */

import spawn from "cross-spawn";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";

import { getClient, type ClientDef, type ClientId, type McpServerSpec } from "./clients.js";

export interface InstallResult {
  client: ClientId;
  configPath?: string;
  method: "file" | "command" | "toml";
}

function readJsonSafe(path: string): Record<string, any> {
  if (!existsSync(path)) return {};
  try {
    const raw = readFileSync(path, "utf-8").trim();
    if (!raw) return {};
    return JSON.parse(raw);
  } catch (e: any) {
    throw new Error(`配置文件 JSON 解析失败 (${path}): ${e.message}`);
  }
}

function writeJsonAtomic(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, "utf-8");
}

function readTomlSafe(path: string): Record<string, any> {
  if (!existsSync(path)) return {};
  try {
    const raw = readFileSync(path, "utf-8");
    if (!raw.trim()) return {};
    return parseToml(raw) as Record<string, any>;
  } catch (e: any) {
    throw new Error(`配置文件 TOML 解析失败 (${path}): ${e.message}`);
  }
}

function writeTomlAtomic(path: string, data: Record<string, any>): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, stringifyToml(data) + "\n", "utf-8");
}

/** Build the TOML-friendly object for one MCP server entry under [mcp_servers.NAME]. */
function buildCodexServerEntry(spec: McpServerSpec): Record<string, unknown> {
  const out: Record<string, unknown> = { enabled: true };
  if (spec.type === "http" && spec.url) {
    out.url = spec.url;
  } else {
    if (spec.command) out.command = spec.command;
    if (spec.args && spec.args.length > 0) out.args = spec.args;
    if (spec.env && Object.keys(spec.env).length > 0) out.env = spec.env;
  }
  return out;
}

function applyRenames(spec: McpServerSpec, def: ClientDef): Record<string, unknown> {
  if (def.kind !== "file") return { ...spec };
  const renames = def.fieldRenames ?? {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(spec)) {
    if (v === undefined) continue;
    const target = (renames as any)[k] ?? k;
    out[target] = v;
  }
  return out;
}

function substituteEnvPlaceholders(value: string, env: Record<string, string>): string {
  let out = value;
  for (const [key, raw] of Object.entries(env)) {
    out = out.replaceAll(`\${${key}}`, raw);
    out = out.replaceAll(`$${key}`, raw);
  }
  return out;
}

function resolveSpecPlaceholders(spec: McpServerSpec): McpServerSpec {
  const env = spec.env ?? {};
  if (Object.keys(env).length === 0) return spec;
  return {
    ...spec,
    args: spec.args?.map((arg) => substituteEnvPlaceholders(arg, env)),
    url: spec.url ? substituteEnvPlaceholders(spec.url, env) : spec.url,
    headers: spec.headers
      ? Object.fromEntries(
          Object.entries(spec.headers).map(([k, v]) => [k, substituteEnvPlaceholders(v, env)])
        )
      : spec.headers,
  };
}

export function installMcp(clientId: ClientId, name: string, spec: McpServerSpec): InstallResult {
  const def = getClient(clientId);
  const resolvedSpec = resolveSpecPlaceholders(spec);

  if (def.kind === "file") {
    const config = readJsonSafe(def.configPath);
    if (!config[def.rootKey] || typeof config[def.rootKey] !== "object") {
      config[def.rootKey] = {};
    }
    config[def.rootKey][name] = applyRenames(resolvedSpec, def);
    writeJsonAtomic(def.configPath, config);
    return { client: clientId, configPath: def.configPath, method: "file" };
  }

  if (def.kind === "toml") {
    const config = readTomlSafe(def.configPath);
    if (!config[def.rootKey] || typeof config[def.rootKey] !== "object") {
      config[def.rootKey] = {};
    }
    (config[def.rootKey] as Record<string, unknown>)[name] = buildCodexServerEntry(resolvedSpec);
    writeTomlAtomic(def.configPath, config);
    return { client: clientId, configPath: def.configPath, method: "toml" };
  }

  const args = def.buildAddArgs(name, resolvedSpec);
  const result = spawn.sync(def.cli, args, { stdio: "inherit" });
  if (result.error) {
    throw new Error(`${def.label} 安装失败 (${def.cli} ${args.join(" ")}): ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${def.label} 安装失败 (${def.cli} ${args.join(" ")}): exit ${result.status}`);
  }
  return { client: clientId, method: "command" };
}

export function uninstallMcp(clientId: ClientId, name: string): InstallResult {
  const def = getClient(clientId);

  if (def.kind === "file") {
    if (!existsSync(def.configPath)) {
      return { client: clientId, configPath: def.configPath, method: "file" };
    }
    const config = readJsonSafe(def.configPath);
    if (config[def.rootKey] && typeof config[def.rootKey] === "object") {
      delete config[def.rootKey][name];
    }
    writeJsonAtomic(def.configPath, config);
    return { client: clientId, configPath: def.configPath, method: "file" };
  }

  if (def.kind === "toml") {
    if (!existsSync(def.configPath)) {
      return { client: clientId, configPath: def.configPath, method: "toml" };
    }
    const config = readTomlSafe(def.configPath);
    const root = config[def.rootKey];
    if (root && typeof root === "object") {
      delete (root as Record<string, unknown>)[name];
    }
    writeTomlAtomic(def.configPath, config);
    return { client: clientId, configPath: def.configPath, method: "toml" };
  }

  const args = def.buildRemoveArgs(name);
  if (args.length === 0) {
    throw new Error(`${def.label} 暂不支持通过 CLI 卸载,请手动编辑配置`);
  }
  try {
    const result = spawn.sync(def.cli, args, { stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`exit ${result.status}`);
  } catch (e: any) {
    throw new Error(`${def.label} 卸载失败: ${e.message}`);
  }
  return { client: clientId, method: "command" };
}

/** Returns map of installed MCP server name -> spec.
 *  - File-based clients: read their config file directly.
 *  - TOML-based clients (codex): read ~/.codex/config.toml.
 *  - Command-based clients with `inspectPath` (e.g. claude-code's ~/.claude.json):
 *    read the JSON file, even though installs go through the CLI.
 *  - Command-based clients without `inspectPath` (e.g. vscode): return null.
 */
export function listInstalledMcps(clientId: ClientId): Record<string, McpServerSpec> | null {
  const def = getClient(clientId);
  if (def.kind === "file") {
    if (!existsSync(def.configPath)) return {};
    const config = readJsonSafe(def.configPath);
    const root = config[def.rootKey];
    if (!root || typeof root !== "object") return {};
    return root as Record<string, McpServerSpec>;
  }
  if (def.kind === "toml") {
    if (!existsSync(def.configPath)) return {};
    const config = readTomlSafe(def.configPath);
    const root = config[def.rootKey];
    if (!root || typeof root !== "object") return {};
    return root as Record<string, McpServerSpec>;
  }
  if (def.inspectPath) {
    if (!existsSync(def.inspectPath)) return {};
    const config = readJsonSafe(def.inspectPath);
    const rootKey = def.inspectRootKey ?? "mcpServers";
    const root = config[rootKey];
    if (!root || typeof root !== "object") return {};
    return root as Record<string, McpServerSpec>;
  }
  return null;
}
