/**
 * MCP client definitions — hctctl native implementation.
 *
 * 各 client 的配置文件路径/CLI 调用方式来自其官方文档,均为公开事实信息。
 * 代码组织、接口设计、命名为 hctctl 原创。
 *
 * Public facts referenced (from each vendor's official docs):
 *   - Claude Code:  https://docs.claude.com/en/docs/claude-code/mcp
 *   - Cursor:       https://docs.cursor.com/context/model-context-protocol
 *   - Windsurf:     https://docs.windsurf.com/windsurf/mcp
 *   - VS Code:      https://code.visualstudio.com/docs/copilot/chat/mcp-servers
 */

import { existsSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";

export type ClientId = "claude-code" | "cursor" | "windsurf" | "vscode" | "codex";

export const ALL_CLIENT_IDS: ClientId[] = ["claude-code", "cursor", "windsurf", "vscode", "codex"];

/** Universal MCP server spec written into / sent to each client. */
export interface McpServerSpec {
  /** stdio: process command */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  /** http transport */
  url?: string;
  /** transport hint, default "stdio" */
  type?: "stdio" | "http";
  /** Claude Code only: local (default) | project | user. Ignored by file-based clients. */
  scope?: "local" | "project" | "user";
}

interface FileBackedClient {
  kind: "file";
  label: string;
  configPath: string;
  /** top-level JSON key under which servers are listed (default: "mcpServers"). */
  rootKey: string;
  /** rename specific fields when writing (e.g. windsurf: url -> serverUrl). */
  fieldRenames?: Partial<Record<keyof McpServerSpec, string>>;
}

interface CommandBackedClient {
  kind: "command";
  label: string;
  /** CLI binary to invoke (must be on PATH). */
  cli: string;
  buildAddArgs(name: string, spec: McpServerSpec): string[];
  buildRemoveArgs(name: string): string[];
  /** List installed MCPs. May be unsupported (returns null then). */
  buildListArgs?(): string[];
  /**
   * Optional file path that hctctl can read directly to list installed MCPs,
   * even though writes go through the CLI. Used for clients (like claude-code)
   * that store user-scope config in a known JSON file.
   */
  inspectPath?: string;
  /** JSON key under inspectPath that holds the MCP map (default: "mcpServers"). */
  inspectRootKey?: string;
}

/** TOML-backed client (Codex CLI: ~/.codex/config.toml [mcp_servers.NAME] tables). */
interface TomlBackedClient {
  kind: "toml";
  label: string;
  configPath: string;
  /** dotted-path prefix for each MCP server table, e.g. "mcp_servers". */
  rootKey: string;
}

export type ClientDef = FileBackedClient | CommandBackedClient | TomlBackedClient;

const HOME = homedir();

function resolveCliBinary(candidates: string[]): string {
  for (const candidate of candidates) {
    if ((candidate.includes("/") || candidate.includes("\\")) && existsSync(candidate)) {
      return candidate;
    }
  }
  const sep = platform() === "win32" ? ";" : ":";
  const pathParts = (process.env.PATH || "").split(sep).filter(Boolean);
  for (const candidate of candidates) {
    if (candidate.includes("/") || candidate.includes("\\")) continue;
    for (const dir of pathParts) {
      const full = join(dir, candidate);
      if (existsSync(full)) return full;
    }
  }
  return candidates[0];
}

const CLAUDE_CLI = resolveCliBinary(platform() === "win32" ? ["claude.cmd", "claude.exe", "claude"] : ["claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude"]);
const VSCODE_CLI = resolveCliBinary(platform() === "win32" ? ["code.cmd", "code.exe", "code"] : ["code", "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code", "/usr/local/bin/code"]);

const CLIENTS: Record<ClientId, ClientDef> = {
  "claude-code": {
    kind: "command",
    label: "Claude Code",
    cli: CLAUDE_CLI,
    buildAddArgs(name, spec) {
      const scopeFlags = spec.scope ? ["--scope", spec.scope] : [];
      if (spec.type === "http" && spec.url) {
        return ["mcp", "add", "--transport", "http", ...scopeFlags, name, spec.url];
      }
      const cmd = spec.command ?? "";
      const args = spec.args ?? [];
      const envFlags: string[] = [];
      for (const [k, v] of Object.entries(spec.env ?? {})) {
        envFlags.push("--env", `${k}=${v}`);
      }
      return ["mcp", "add", "--transport", "stdio", ...scopeFlags, name, ...envFlags, "--", cmd, ...args];
    },
    buildRemoveArgs(name) {
      return ["mcp", "remove", name];
    },
    buildListArgs() {
      return ["mcp", "list"];
    },
    inspectPath: join(HOME, ".claude.json"),
    inspectRootKey: "mcpServers",
  },

  cursor: {
    kind: "file",
    label: "Cursor",
    configPath: join(HOME, ".cursor", "mcp.json"),
    rootKey: "mcpServers",
  },

  windsurf: {
    kind: "file",
    label: "Windsurf",
    configPath: join(HOME, ".codeium", "windsurf", "mcp_config.json"),
    rootKey: "mcpServers",
    fieldRenames: { url: "serverUrl" },
  },

  vscode: {
    kind: "command",
    label: "VS Code",
    cli: VSCODE_CLI,
    buildAddArgs(name, spec) {
      const payload: Record<string, unknown> = { name };
      if (spec.type === "http" && spec.url) {
        payload.type = "http";
        payload.url = spec.url;
      } else {
        payload.command = spec.command ?? "";
        payload.args = spec.args ?? [];
        if (spec.env) payload.env = spec.env;
      }
      return ["--add-mcp", JSON.stringify(payload)];
    },
    buildRemoveArgs() {
      return [];
    },
  },

  codex: {
    kind: "toml",
    label: "Codex",
    configPath: join(HOME, ".codex", "config.toml"),
    rootKey: "mcp_servers",
  },
};

export function getClient(id: string): ClientDef {
  const normalized = id.toLowerCase() as ClientId;
  const def = CLIENTS[normalized];
  if (!def) {
    throw new Error(`未知客户端: ${id}。可选: ${ALL_CLIENT_IDS.join(", ")}`);
  }
  return def;
}

export function isClientId(id: string): id is ClientId {
  return (ALL_CLIENT_IDS as string[]).includes(id);
}
