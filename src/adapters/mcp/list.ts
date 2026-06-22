import { Command } from "commander";
import chalk from "chalk";

import { listInstalledMcps } from "./installer.js";
import { ALL_CLIENT_IDS, isClientId, type ClientId } from "./clients.js";
import { log } from "../../utils/logger.js";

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

export function registerMcpListCommand(program: Command): void {
  program
    .command("list")
    .alias("ls")
    .description("列出本机已装的 MCP servers (按客户端分组)")
    .option("--client <ids>", "限定客户端 (逗号分隔, 默认列出所有)", "*")
    .action((opts: { client?: string }) => {
      let clients: ClientId[];
      try {
        clients = parseClients(opts.client);
      } catch (e: any) {
        log.error(e.message);
        return;
      }

      let totalShown = 0;
      for (const c of clients) {
        const servers = listInstalledMcps(c);
        if (servers === null) {
          console.log(chalk.dim(`[${c}] (命令型客户端,运行 ${c === "claude-code" ? "claude mcp list" : "对应工具自带命令"} 查看)`));
          continue;
        }
        const names = Object.keys(servers);
        if (names.length === 0) {
          console.log(chalk.dim(`[${c}] 无已装 MCP`));
          continue;
        }
        console.log(chalk.bold(`[${c}] ${names.length} 个`));
        for (const n of names) {
          const spec = servers[n] as any;
          const sig = spec?.command
            ? `${spec.command} ${(spec.args ?? []).join(" ")}`.trim()
            : spec?.url || spec?.serverUrl || "(无 command/url)";
          console.log(`  ${chalk.green(n)}  ${chalk.dim(sig)}`);
        }
        totalShown += names.length;
      }

      if (totalShown === 0) {
        log.dim("提示: 安装一个 MCP: hctctl mcp install <name> --client cursor --command npx --args '-y,foo-mcp'");
      }
    });
}
