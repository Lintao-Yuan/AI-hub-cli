import { Command } from "commander";
import chalk from "chalk";
import { existsSync } from "node:fs";

import { ALL_CLIENT_IDS, getClient } from "./clients.js";

export function registerMcpClientsCommand(program: Command): void {
  program
    .command("clients")
    .description("列出 hctctl 支持的 MCP 客户端及其配置位置")
    .action(() => {
      console.log(chalk.bold(`\nhctctl 支持的 MCP 客户端 (${ALL_CLIENT_IDS.length} 个):\n`));
      for (const id of ALL_CLIENT_IDS) {
        const def = getClient(id);
        console.log(`  ${chalk.green(id.padEnd(13))} ${chalk.dim(def.label)}`);
        if (def.kind === "file") {
          const exists = existsSync(def.configPath);
          const tag = exists ? chalk.green("[存在]") : chalk.dim("[未创建]");
          console.log(`    配置: ${def.configPath} ${tag}`);
        } else {
          console.log(`    类型: 命令型 (走 ${chalk.cyan(def.cli)} CLI)`);
          if (def.inspectPath) {
            const exists = existsSync(def.inspectPath);
            const tag = exists ? chalk.green("[存在]") : chalk.dim("[未创建]");
            console.log(`    配置: ${def.inspectPath} ${tag}`);
          }
        }
        console.log();
      }
    });
}
