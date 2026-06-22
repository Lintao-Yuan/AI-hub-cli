/**
 * `hctctl plugin install <name>` — fetch plugin spec from HCT Hub backend,
 * dispatch to per-IDE installer, report install_count up.
 */

import { Command } from "commander";

import { api } from "../../api/client.js";
import { ensureAuthed } from "../../commands/auth.js";
import { log } from "../../utils/logger.js";
import { checkForUpdates } from "../../utils/updater.js";
import {
  installPlugin,
  uninstallPlugin,
  ALL_PLUGIN_CLIENTS,
  isPluginClientId,
  type PluginClientId,
  type PluginInstallSpec,
} from "./installer.js";

interface InstallOpts {
  client?: string;
}

interface PluginResponse {
  name: string;
  display_name: string;
  spec: {
    source_type: string;
    source_repo?: string | null;
    source_path?: string | null;
    git_sha?: string | null;
    upstream_marketplace_name?: string | null;
    upstream_marketplace_source?: string | null;
  };
}

function parseClients(input?: string): PluginClientId[] {
  // Plugin default differs from MCP: only claude-code by default,
  // because plugin compatibility varies per IDE.
  if (!input || input === "*") return [...ALL_PLUGIN_CLIENTS];
  const items = input.split(",").map((s) => s.trim()).filter(Boolean);
  for (const c of items) {
    if (!isPluginClientId(c)) {
      throw new Error(
        `未知客户端: ${c}。可选: ${ALL_PLUGIN_CLIENTS.join(", ")}`
      );
    }
  }
  return items as PluginClientId[];
}

async function fetchPlugin(name: string): Promise<PluginResponse> {
  const r = await api.get(`/api/plugin/${encodeURIComponent(name)}`);
  if (!r.ok) {
    throw new Error(`Plugin '${name}' 不存在 (HTTP ${r.status})`);
  }
  return (await r.json()) as PluginResponse;
}

async function reportInstall(name: string, client: string): Promise<void> {
  try {
    const r = await api.post(`/api/plugin/${encodeURIComponent(name)}/install`, {
      client,
      source: "cli",
    });
    if (!r.ok && r.status !== 204) log.dim(`  上报失败 (${r.status})`);
  } catch (e: any) {
    log.dim(`  上报异常: ${e.message}`);
  }
}

async function reportUninstall(name: string, client: string): Promise<void> {
  try {
    const r = await api.delete(
      `/api/plugin/${encodeURIComponent(name)}/install?client=${encodeURIComponent(client)}`
    );
    if (!r.ok && r.status !== 204) log.dim(`  上报卸载失败 (${r.status})`);
  } catch (e: any) {
    log.dim(`  上报卸载异常: ${e.message}`);
  }
}

function specFromPlugin(plugin: PluginResponse): PluginInstallSpec {
  const upstreamName = plugin.spec.upstream_marketplace_name;
  const upstreamSource = plugin.spec.upstream_marketplace_source;
  if (!upstreamName || !upstreamSource) {
    throw new Error(
      `Plugin '${plugin.name}' 缺少上游 marketplace 信息（HCT Hub 后台需重新同步）。`
    );
  }
  return {
    name: plugin.name,
    upstreamMarketplaceName: upstreamName,
    upstreamMarketplaceSource: upstreamSource,
    sourceRepo: plugin.spec.source_repo ?? null,
    sourcePath: plugin.spec.source_path ?? null,
    gitSha: plugin.spec.git_sha ?? null,
  };
}

export function registerPluginInstallCommand(program: Command): void {
  program
    .command("install <name>")
    .description("从 HCT Hub 安装 plugin (默认装到 Claude Code)")
    .option(
      "--client <ids>",
      `目标客户端 (逗号分隔, 可选: ${ALL_PLUGIN_CLIENTS.join(", ")}, * = 全部)`,
      "claude-code"
    )
    .action(async (name: string, opts: InstallOpts) => {
      await ensureAuthed();
      // 关键命令:强制刷新版本检查
      await checkForUpdates({ force: true });

      let clients: PluginClientId[];
      try {
        clients = parseClients(opts.client);
      } catch (e: any) {
        log.error(e.message);
        return;
      }

      let plugin: PluginResponse;
      try {
        plugin = await fetchPlugin(name);
      } catch (e: any) {
        log.error(e.message);
        return;
      }

      let spec: PluginInstallSpec;
      try {
        spec = specFromPlugin(plugin);
      } catch (e: any) {
        log.error(e.message);
        return;
      }
      log.info(`安装 ${plugin.display_name} (${name}) 到: ${clients.join(", ")}`);
      log.dim(`  marketplace: ${spec.upstreamMarketplaceName} (${spec.upstreamMarketplaceSource})`);

      let okCount = 0;
      for (const c of clients) {
        const res = installPlugin(c, spec);
        if (res.ok) {
          log.success(`  ${c}: ${res.method ?? "ok"}`);
          okCount++;
          await reportInstall(name, c);
        } else {
          log.error(`  ${c}: ${res.reason ?? "失败"}`);
        }
      }

      if (okCount === clients.length) log.success(`Plugin ${name} 安装完成 (${okCount}/${clients.length})`);
      else log.warn(`部分安装成功 (${okCount}/${clients.length})`);
      log.dim(`提示:在 Claude Code / Cursor 中重启会话以加载 plugin。`);
    });
}

export function registerPluginRemoveCommand(program: Command): void {
  program
    .command("uninstall <name>")
    .alias("remove")
    .description("从本机移除 plugin 配置")
    .option("--client <ids>", "目标客户端 (逗号分隔, 默认所有)", "*")
    .action(async (name: string, opts: InstallOpts) => {
      let clients: PluginClientId[];
      try {
        clients = parseClients(opts.client);
      } catch (e: any) {
        log.error(e.message);
        return;
      }

      // For uninstall we still need the upstream marketplace name to find the
      // settings.json key. Fetch the plugin record from the hub.
      let plugin: PluginResponse;
      try {
        plugin = await fetchPlugin(name);
      } catch (e: any) {
        log.error(e.message);
        return;
      }
      const upstreamName = plugin.spec.upstream_marketplace_name;
      const upstreamSource = plugin.spec.upstream_marketplace_source;
      if (!upstreamName || !upstreamSource) {
        log.error(`Plugin '${name}' 缺少上游 marketplace 信息`);
        return;
      }
      const spec: PluginInstallSpec = {
        name,
        upstreamMarketplaceName: upstreamName,
        upstreamMarketplaceSource: upstreamSource,
      };

      let okCount = 0;
      for (const c of clients) {
        const res = uninstallPlugin(c, spec);
        if (res.ok) {
          log.success(`  ${c}: ${res.method ?? "removed"}`);
          okCount++;
          await reportUninstall(name, c);
        } else {
          log.dim(`  ${c}: ${res.reason ?? "skipped"}`);
        }
      }
      log.info(`卸载完成 (${okCount}/${clients.length})`);
    });
}

export function registerPluginListCommand(program: Command): void {
  program
    .command("list")
    .alias("ls")
    .description("列出 HCT Hub 上的 plugin")
    .option("--category <c>", "按分类过滤")
    .action(async (opts: { category?: string }) => {
      const params = new URLSearchParams();
      if (opts.category) params.set("category", opts.category);
      params.set("page_size", "100");
      let r;
      try {
        r = await api.get(`/api/plugin?${params}`);
      } catch (e: any) {
        log.error(`请求失败: ${e.message}`);
        return;
      }
      if (!r.ok) {
        log.error(`HTTP ${r.status}`);
        return;
      }
      const data = (await r.json()) as { items: PluginResponse[]; total: number };
      log.info(`共 ${data.total} 个 plugin`);
      for (const p of data.items) {
        const repo = p.spec.source_repo ?? "—";
        const sha = p.spec.git_sha ? ` @ ${p.spec.git_sha.slice(0, 8)}` : "";
        log.info(`  ${p.name.padEnd(24)} ${repo}${sha}`);
      }
    });
}
