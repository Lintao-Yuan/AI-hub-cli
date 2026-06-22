import { Command } from "commander";

import { registerMcpInstallCommand } from "./install.js";
import { registerMcpRemoveCommand } from "./remove.js";
import { registerMcpListCommand } from "./list.js";
import { registerMcpInfoCommand } from "./info.js";
import { registerMcpClientsCommand } from "./clients-list.js";
import { registerMcpDoctorCommand } from "./doctor.js";

export function makeMcpCommand(): Command {
  const mcp = new Command("mcp").description("管理 MCP servers");
  registerMcpInstallCommand(mcp);
  registerMcpRemoveCommand(mcp);
  registerMcpListCommand(mcp);
  registerMcpInfoCommand(mcp);
  registerMcpClientsCommand(mcp);
  registerMcpDoctorCommand(mcp);
  return mcp;
}
