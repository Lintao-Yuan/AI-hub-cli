import { Command } from "commander";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { registerAuthCommands } from "./commands/auth.js";
import { registerLegacyAliases } from "./commands/legacy.js";
import { registerHandleCommand } from "./commands/handle.js";
import { makeSkillCommand } from "./adapters/skill/index.js";
import { makeMcpCommand } from "./adapters/mcp/index.js";
import { makePluginCommand } from "./adapters/plugin/index.js";
import { checkForUpdates, selfUpdate } from "./utils/updater.js";
import { registerProtocolCommands } from "./utils/protocol-registrar.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf-8"));

const program = new Command();

program
  .name("hctctl")
  .description("HCT Agent 资源管理器 — 统一管理 skills / MCP servers / plugins")
  .version(pkg.version);

program.addCommand(makeSkillCommand());
program.addCommand(makeMcpCommand());
program.addCommand(makePluginCommand());
registerAuthCommands(program);
registerHandleCommand(program);
registerProtocolCommands(program);

program
  .command("self-update")
  .description("更新 hctctl 到最新版本")
  .action(() => {
    selfUpdate();
  });

registerLegacyAliases(program);

await checkForUpdates();

program.parse();
