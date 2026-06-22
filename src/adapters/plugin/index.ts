import { Command } from "commander";

import {
  registerPluginInstallCommand,
  registerPluginRemoveCommand,
  registerPluginListCommand,
} from "./install.js";

export function makePluginCommand(): Command {
  const plugin = new Command("plugin").description(
    "管理 Claude Code / Cursor 插件 (从 HCT Hub 安装/卸载)"
  );
  registerPluginInstallCommand(plugin);
  registerPluginRemoveCommand(plugin);
  registerPluginListCommand(plugin);
  return plugin;
}
