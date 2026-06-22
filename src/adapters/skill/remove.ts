import { Command } from "commander";

import { api } from "../../api/client.js";
import { removeSkill } from "./installer.js";
import { log } from "../../utils/logger.js";

export function registerSkillRemoveCommand(program: Command): void {
  program
    .command("remove <name>")
    .alias("rm")
    .description("卸载技能")
    .option("--project", "从当前项目卸载")
    .option("--agent <agent>", "指定 agent")
    .action(async (name: string, opts: { project?: boolean; agent?: string }) => {
      const dirs = removeSkill(name, { project: opts.project, agentFilter: opts.agent });
      if (dirs.length === 0) {
        log.warn(`技能 '${name}' 未找到。`);
        return;
      }

      await api.delete(`/api/skills/${name}/install`).catch(() => {});

      log.success(`已卸载 ${name}`);
      for (const dir of dirs) {
        log.dim(`  x ${dir}`);
      }
    });
}
