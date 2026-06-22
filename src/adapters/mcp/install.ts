import { Command } from "commander";

import { installMcp, type InstallResult } from "./installer.js";
import { ALL_CLIENT_IDS, isClientId, type ClientId, type McpServerSpec } from "./clients.js";
import { getToken } from "../../auth/credential-store.js";
import { ensureAuthed } from "../../commands/auth.js";
import { getConfig } from "../../utils/config.js";
import { log } from "../../utils/logger.js";
import { checkForUpdates } from "../../utils/updater.js";

interface InstallOpts {
  client?: string;
  command?: string;
  args?: string;
  env?: string[];
  url?: string;
  http?: boolean;
  scope?: string;
}

async function reportInstall(name: string, client: string): Promise<void> {
  // Best-effort: report install to platform so dashboards / "我的" 已安装 列表
  // 能反映出来。失败不影响本地安装结果(local-param 模式可能装的是
  // off-registry / 用户未登录场景),只发警告。
  const token = getToken();
  if (!token) return; // 未登录就不上报,但本地安装继续
  const { apiBaseUrl } = getConfig();
  try {
    const resp = await fetch(`${apiBaseUrl}/api/mcp/${encodeURIComponent(name)}/install`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ client, source: "cli" }),
    });
    if (!resp.ok && resp.status !== 204) {
      log.dim(`  上报安装失败 (${resp.status}) — 不影响本地配置`);
    }
  } catch {
    /* network not reachable — silent */
  }
}

function parseClients(input?: string): ClientId[] {
  if (!input || input === "*") return [...ALL_CLIENT_IDS];
  const items = input.split(",").map((s) => s.trim()).filter(Boolean);
  for (const c of items) {
    if (!isClientId(c)) {
      throw new Error(`未知客户端: ${c}。可选: ${ALL_CLIENT_IDS.join(", ")}`);
    }
  }
  return items as ClientId[];
}

function parseEnvFlags(flags: string[] | undefined): Record<string, string> | undefined {
  if (!flags || flags.length === 0) return undefined;
  const env: Record<string, string> = {};
  for (const f of flags) {
    const idx = f.indexOf("=");
    if (idx <= 0) {
      throw new Error(`--env 格式错误: '${f}',应为 KEY=VALUE`);
    }
    env[f.slice(0, idx)] = f.slice(idx + 1);
  }
  return env;
}

export function registerMcpInstallCommand(program: Command): void {
  program
    .command("install <name>")
    .description("以本地参数模式安装 MCP server (不查注册表)")
    .option("--client <ids>", "目标客户端 (逗号分隔, 默认安装到所有可用; 用 * 显式所有)", "claude-code")
    .option("--command <cmd>", "stdio 启动命令 (例: npx)")
    .option("--args <args>", "stdio 命令参数 (逗号分隔, 例: '-y,foo-mcp')")
    .option("--env <KV...>", "环境变量, 可多次, 例: --env API_KEY=xxx --env LOG=1")
    .option("--url <url>", "http 传输的 URL")
    .option("--http", "使用 http 传输 (默认 stdio)")
    .option("-s, --scope <scope>", "claude-code: local|project|user (默认 user, 全局可见)", "user")
    .action(async (name: string, opts: InstallOpts) => {
      await ensureAuthed();
      // 关键命令:强制刷新版本检查
      await checkForUpdates({ force: true });

      let clients: ClientId[];
      try {
        clients = parseClients(opts.client);
      } catch (e: any) {
        log.error(e.message);
        return;
      }

      const useHttp = !!opts.http || (!opts.command && !!opts.url);
      const scope = (opts.scope ?? "user") as "local" | "project" | "user";
      if (!["local", "project", "user"].includes(scope)) {
        log.error(`--scope 取值必须是 local/project/user`);
        return;
      }
      const spec: McpServerSpec = useHttp
        ? { type: "http", url: opts.url, scope }
        : {
            type: "stdio",
            command: opts.command,
            args: opts.args ? opts.args.split(",").map((s) => s.trim()).filter(Boolean) : [],
            scope,
          };

      try {
        spec.env = parseEnvFlags(opts.env);
      } catch (e: any) {
        log.error(e.message);
        return;
      }

      if (useHttp && !spec.url) {
        log.error("http 模式必须提供 --url");
        return;
      }
      if (!useHttp && !spec.command) {
        log.error("stdio 模式必须提供 --command");
        return;
      }

      const results: InstallResult[] = [];
      const failed: { client: ClientId; error: string }[] = [];
      for (const c of clients) {
        try {
          results.push(installMcp(c, name, spec));
          await reportInstall(name, c);
        } catch (e: any) {
          failed.push({ client: c, error: e.message });
        }
      }

      if (results.length > 0) {
        log.success(`已安装 ${name} 到 ${results.length} 个客户端`);
        for (const r of results) {
          if (r.method === "file") log.dim(`  -> ${r.client}: ${r.configPath}`);
          else log.dim(`  -> ${r.client}: (CLI)`);
        }
      }
      if (failed.length > 0) {
        for (const f of failed) {
          log.warn(`${f.client} 失败: ${f.error}`);
        }
      }
    });
}
