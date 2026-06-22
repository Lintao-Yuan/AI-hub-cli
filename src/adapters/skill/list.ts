import { Command } from "commander";
import chalk from "chalk";

import { getInstalledSkills, listLocalSkills } from "./installer.js";

export function registerSkillListCommand(program: Command): void {
  program
    .command("list")
    .alias("ls")
    .description("列出已安装的技能")
    .action(() => {
      const localSkills = listLocalSkills();
      const tracked = getInstalledSkills();

      if (localSkills.length === 0) {
        console.log("暂无已安装的技能。运行: hctctl skill add <name>");
        return;
      }

      console.log(chalk.bold(`已安装 ${localSkills.length} 个技能:\n`));
      for (const s of localSkills) {
        const info = tracked.find((t) => t.name === s.name);
        const source = info?.source || "local";
        const version = info?.version ? `v${info.version}` : "";
        const date = info ? new Date(info.installedAt).toLocaleDateString("zh-CN") : "";
        const meta = [version, source, date].filter(Boolean).join("  ");
        console.log(`  ${chalk.green(s.name)}  ${chalk.dim(meta)}`);
        console.log(`    ${chalk.dim(s.path)}`);
      }
    });
}
