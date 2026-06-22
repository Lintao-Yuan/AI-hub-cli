/**
 * Plugin installer — dispatches per-IDE.
 *
 * Claude Code path: install through the plugin's UPSTREAM marketplace, not via
 * a hub-owned middleman. So `claude plugin marketplace add <upstream-repo>`
 * + `claude plugin install <name>@<upstream-marketplace-name>`. Falls back to
 * mutating ~/.claude/settings.json with the same upstream values.
 *
 * Cursor path (2.5+): write the plugin into ~/.cursor/settings.json plugins array.
 *   Cursor's `/add-plugin` is an in-app slash command and not a system CLI.
 *
 * Codex path: try `codex plugin add <https-url>#<sha>`, falling back to
 *   ~/.codex/config.json plugins entry (best-effort).
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";

export type PluginClientId = "claude-code" | "cursor" | "codex";

export interface PluginInstallSpec {
  name: string;                              // plugin name (e.g. "frontend-design")
  upstreamMarketplaceName: string;           // e.g. "claude-plugins-official"
  upstreamMarketplaceSource: string;         // e.g. "anthropics/claude-plugins-official"
  sourceRepo?: string | null;                // for Cursor / Codex: source repo of the plugin itself
  sourcePath?: string | null;
  gitSha?: string | null;
}

export interface PluginInstallResult {
  client: PluginClientId;
  ok: boolean;
  method?: string;
  reason?: string;
}

const HOME = homedir();
const CLAUDE_SETTINGS = join(HOME, ".claude", "settings.json");
const CLAUDE_PLUGIN_CACHE = join(HOME, ".claude", "plugins", "cache");
const CLAUDE_INSTALLED_PLUGINS = join(
  HOME,
  ".claude",
  "plugins",
  "installed_plugins.json",
);
const CURSOR_SETTINGS = join(HOME, ".cursor", "settings.json");
const CODEX_CONFIG = join(HOME, ".codex", "config.json");

// Wipe the on-disk clone of a single plugin from the Claude Code marketplace
// cache. Path layout: ~/.claude/plugins/cache/<marketplace>/<plugin>/...
// Sibling plugins under the same marketplace stay intact.
function purgeClaudePluginCache(spec: PluginInstallSpec): boolean {
  const dir = join(
    CLAUDE_PLUGIN_CACHE,
    spec.upstreamMarketplaceName,
    spec.name,
  );
  if (!existsSync(dir)) return false;
  rmSync(dir, { recursive: true, force: true });
  return true;
}

// Remove the plugin's record from installed_plugins.json so it disappears
// from Claude Code's "Manage Plugins → INSTALLED" UI list (not just toggled off).
function purgeClaudeInstalledRegistry(spec: PluginInstallSpec): boolean {
  if (!existsSync(CLAUDE_INSTALLED_PLUGINS)) return false;
  const data = readJson(CLAUDE_INSTALLED_PLUGINS);
  const plugins = (data.plugins as Record<string, unknown>) ?? {};
  const key = `${spec.name}@${spec.upstreamMarketplaceName}`;
  if (!(key in plugins)) return false;
  delete plugins[key];
  data.plugins = plugins;
  writeJsonAtomic(CLAUDE_INSTALLED_PLUGINS, data);
  return true;
}

// ── helpers ──────────────────────────────────────────────────────────

function readJson(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function writeJsonAtomic(path: string, obj: Record<string, unknown>): void {
  if (!existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf-8");
  renameSync(tmp, path);
}

function tryClaudeCli(args: string[]): boolean {
  // shell: true so Windows can resolve `claude.cmd` (npm global shim).
  // Args are sourced from our backend (validated upstream marketplace name +
  // plugin name), so shell-injection is not a concern here.
  try {
    const r = spawnSync("claude", args, { stdio: "pipe", shell: true });
    return r.status === 0;
  } catch {
    return false;
  }
}

// ── Claude Code ──────────────────────────────────────────────────────

function installToClaude(spec: PluginInstallSpec): PluginInstallResult {
  // Best path: shell out to `claude plugin` using the upstream marketplace ref.
  // Claude Code accepts owner/repo shorthand for github-hosted marketplaces.
  if (
    tryClaudeCli(["plugin", "marketplace", "add", spec.upstreamMarketplaceSource]) &&
    tryClaudeCli([
      "plugin",
      "install",
      `${spec.name}@${spec.upstreamMarketplaceName}`,
    ])
  ) {
    return { client: "claude-code", ok: true, method: "claude-cli" };
  }
  // Fallback: edit ~/.claude/settings.json directly, mirroring what the CLI would write.
  const settings = readJson(CLAUDE_SETTINGS);
  const marketplaces =
    (settings.extraKnownMarketplaces as Record<string, unknown>) ?? {};
  marketplaces[spec.upstreamMarketplaceName] = {
    source: { source: "github", repo: spec.upstreamMarketplaceSource },
  };
  settings.extraKnownMarketplaces = marketplaces;

  const enabled = (settings.enabledPlugins as Record<string, boolean>) ?? {};
  enabled[`${spec.name}@${spec.upstreamMarketplaceName}`] = true;
  settings.enabledPlugins = enabled;

  writeJsonAtomic(CLAUDE_SETTINGS, settings);
  return { client: "claude-code", ok: true, method: "settings.json" };
}

function uninstallFromClaude(spec: PluginInstallSpec): PluginInstallResult {
  // 1. Remove from settings.json (disables it for new sessions).
  let method = "settings.json";
  const cliOk = tryClaudeCli([
    "plugin",
    "uninstall",
    `${spec.name}@${spec.upstreamMarketplaceName}`,
  ]);
  if (cliOk) {
    method = "claude-cli";
  } else {
    const settings = readJson(CLAUDE_SETTINGS);
    const enabled = (settings.enabledPlugins as Record<string, boolean>) ?? {};
    delete enabled[`${spec.name}@${spec.upstreamMarketplaceName}`];
    settings.enabledPlugins = enabled;
    writeJsonAtomic(CLAUDE_SETTINGS, settings);
  }
  // 2. Wipe the cached git clone so the plugin is fully gone, not just disabled.
  let purgedCache = false;
  let purgedRegistry = false;
  try {
    purgedCache = purgeClaudePluginCache(spec);
  } catch {
    /* best effort — settings.json change already worked */
  }
  // 3. Remove from installed_plugins.json so it disappears from the
  //    Manage Plugins → INSTALLED UI list, not just shown with toggle off.
  try {
    purgedRegistry = purgeClaudeInstalledRegistry(spec);
  } catch {
    /* best effort */
  }
  const extras: string[] = [];
  if (purgedCache) extras.push("purge-cache");
  if (purgedRegistry) extras.push("purge-registry");
  return {
    client: "claude-code",
    ok: true,
    method: extras.length ? `${method}+${extras.join("+")}` : method,
  };
}

// ── Cursor 2.5+ ──────────────────────────────────────────────────────

interface CursorPlugin {
  name: string;
  source: { type: string; repo?: string; path?: string; ref?: string };
}

function installToCursor(spec: PluginInstallSpec): PluginInstallResult {
  if (!spec.sourceRepo) {
    return {
      client: "cursor",
      ok: false,
      reason: "Cursor 需要 source_repo 才能安装,请在 HCT Hub 后台补全 Plugin 来源",
    };
  }
  const settings = readJson(CURSOR_SETTINGS);
  const plugins = (settings.plugins as CursorPlugin[]) ?? [];
  const filtered = plugins.filter((p) => p.name !== spec.name);
  filtered.push({
    name: spec.name,
    source: {
      type: "github",
      repo: spec.sourceRepo,
      ...(spec.sourcePath ? { path: spec.sourcePath } : {}),
      ...(spec.gitSha ? { ref: spec.gitSha } : {}),
    },
  });
  settings.plugins = filtered;
  writeJsonAtomic(CURSOR_SETTINGS, settings);
  return { client: "cursor", ok: true, method: "settings.json" };
}

function uninstallFromCursor(spec: PluginInstallSpec): PluginInstallResult {
  const settings = readJson(CURSOR_SETTINGS);
  const plugins = (settings.plugins as CursorPlugin[]) ?? [];
  settings.plugins = plugins.filter((p) => p.name !== spec.name);
  writeJsonAtomic(CURSOR_SETTINGS, settings);
  return { client: "cursor", ok: true, method: "settings.json" };
}

// ── Codex CLI ────────────────────────────────────────────────────────

interface CodexPlugin {
  name: string;
  url?: string;
  ref?: string;
}

function installToCodex(spec: PluginInstallSpec): PluginInstallResult {
  if (!spec.sourceRepo) {
    return {
      client: "codex",
      ok: false,
      reason: "Codex 需要 source_repo,请在 HCT Hub 后台补全",
    };
  }
  const cloneUrl = `https://github.com/${spec.sourceRepo}.git`;
  try {
    const args = [
      "plugin",
      "add",
      spec.gitSha ? `${cloneUrl}#${spec.gitSha}` : cloneUrl,
    ];
    const r = spawnSync("codex", args, { stdio: "pipe" });
    if (r.status === 0) {
      return { client: "codex", ok: true, method: "codex-cli" };
    }
  } catch {
    /* fall through */
  }
  const cfg = readJson(CODEX_CONFIG);
  const plugins = (cfg.plugins as CodexPlugin[]) ?? [];
  const filtered = plugins.filter((p) => p.name !== spec.name);
  filtered.push({
    name: spec.name,
    url: cloneUrl,
    ...(spec.gitSha ? { ref: spec.gitSha } : {}),
  });
  cfg.plugins = filtered;
  writeJsonAtomic(CODEX_CONFIG, cfg);
  return { client: "codex", ok: true, method: "config.json" };
}

function uninstallFromCodex(spec: PluginInstallSpec): PluginInstallResult {
  try {
    const r = spawnSync("codex", ["plugin", "remove", spec.name], { stdio: "pipe" });
    if (r.status === 0) {
      return { client: "codex", ok: true, method: "codex-cli" };
    }
  } catch {
    /* fall through */
  }
  const cfg = readJson(CODEX_CONFIG);
  const plugins = (cfg.plugins as CodexPlugin[]) ?? [];
  cfg.plugins = plugins.filter((p) => p.name !== spec.name);
  writeJsonAtomic(CODEX_CONFIG, cfg);
  return { client: "codex", ok: true, method: "config.json" };
}

// ── Public API ──────────────────────────────────────────────────────

export function installPlugin(
  client: PluginClientId,
  spec: PluginInstallSpec
): PluginInstallResult {
  switch (client) {
    case "claude-code":
      return installToClaude(spec);
    case "cursor":
      return installToCursor(spec);
    case "codex":
      return installToCodex(spec);
  }
}

export function uninstallPlugin(
  client: PluginClientId,
  spec: PluginInstallSpec
): PluginInstallResult {
  switch (client) {
    case "claude-code":
      return uninstallFromClaude(spec);
    case "cursor":
      return uninstallFromCursor(spec);
    case "codex":
      return uninstallFromCodex(spec);
  }
}

export const ALL_PLUGIN_CLIENTS: PluginClientId[] = [
  "claude-code",
  "cursor",
  "codex",
];

export function isPluginClientId(s: string): s is PluginClientId {
  return (ALL_PLUGIN_CLIENTS as string[]).includes(s);
}
