import { Command } from "commander";

import { uninstallMcp } from "./installer.js";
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

export function registerMcpRemoveCommand(program: Command): void {
  program
    .command("remove <name>")
    .aliases(["rm", "uninstall"])
    .description("从客户端移除 MCP server")
    .option("--client <ids>", "目标客户端 (逗号分隔, 默认 claude-code; 用 * 移除所有)", "claude-code")
    .action(async (name: string, opts: { client?: string }) => {
      let clients: ClientId[];
      try {
        clients = parseClients(opts.client);
      } catch (e: any) {
        log.error(e.message);
        return;
      }

      let succeeded = 0;
      for (const c of clients) {
        try {
          const r = uninstallMcp(c, name);
          succeeded++;
          if (r.method === "file") log.dim(`  x ${c}: ${r.configPath}`);
          else log.dim(`  x ${c}: (CLI)`);
        } catch (e: any) {
          log.warn(`${c} 移除失败: ${e.message}`);
        }
      }

      if (succeeded > 0) log.success(`已从 ${succeeded} 个客户端移除 ${name}`);
    });
}
