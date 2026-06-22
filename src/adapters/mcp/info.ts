import { Command } from "commander";
import chalk from "chalk";

import { listInstalledMcps } from "./installer.js";
import { ALL_CLIENT_IDS, type ClientId, type McpServerSpec } from "./clients.js";
import { log } from "../../utils/logger.js";

export function registerMcpInfoCommand(program: Command): void {
  program
    .command("info <name>")
    .description("查看本机已装某个 MCP 的详情 (聚合所有客户端)")
    .action((name: string) => {
      const found: { client: ClientId; spec: McpServerSpec }[] = [];
      const opaque: ClientId[] = [];

      for (const c of ALL_CLIENT_IDS) {
        const servers = listInstalledMcps(c);
        if (servers === null) {
          opaque.push(c);
          continue;
        }
        if (servers[name]) {
          found.push({ client: c, spec: servers[name] });
        }
      }

      if (found.length === 0) {
        log.warn(`未在任何客户端找到名为 '${name}' 的 MCP`);
        if (opaque.length > 0) {
          log.dim(`  (无法读取的客户端: ${opaque.join(", ")})`);
        }
        log.dim(`  提示: hctctl mcp list  查看所有已装`);
        return;
      }

      console.log(chalk.bold(`\n${name}`));
      console.log(chalk.dim(`安装于 ${found.length} 个客户端:\n`));

      for (const { client, spec } of found) {
        console.log(chalk.cyan(`[${client}]`));
        const transport = spec.type ?? (spec.url ? "http" : "stdio");
        console.log(`  传输: ${transport}`);
        if (spec.command) {
          console.log(`  命令: ${spec.command} ${(spec.args ?? []).join(" ")}`.trimEnd());
        }
        if (spec.url) console.log(`  URL : ${spec.url}`);
        if ((spec as any).serverUrl) console.log(`  URL : ${(spec as any).serverUrl}`);
        if (spec.env && Object.keys(spec.env).length > 0) {
          console.log(`  环境: ${Object.keys(spec.env).map((k) => `${k}=***`).join(", ")}`);
        }
        if (spec.scope) console.log(`  作用域: ${spec.scope}`);
        console.log();
      }

      if (opaque.length > 0) {
        log.dim(`(无法读取的客户端,跳过: ${opaque.join(", ")})`);
      }
    });
}
