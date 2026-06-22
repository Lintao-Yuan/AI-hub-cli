import { Command } from "commander";
import chalk from "chalk";
import ora from "ora";

import { api } from "../../api/client.js";
import { log } from "../../utils/logger.js";

interface SkillItem {
  name: string;
  display_name: string;
  description: string | null;
  install_count: number;
  tags: string[];
}

export function registerSkillSearchCommand(program: Command): void {
  program
    .command("search <query>")
    .description("搜索技能(默认全平台,加 --mine 只搜本部门可见)")
    .option("--mine", "只搜本部门可见的技能(public + 我部门 scope 内)")
    .action(async (query: string, opts: { mine?: boolean }) => {
      const spinner = ora("搜索中...").start();
      try {
        const view = opts.mine ? "mine" : "all";
        const resp = await api.get(
          `/api/skills/search?q=${encodeURIComponent(query)}&view=${view}`
        );
        if (!resp.ok) {
          spinner.stop();
          log.error("搜索失败");
          return;
        }

        const data = (await resp.json()) as { items: SkillItem[]; total: number };
        spinner.stop();

        if (data.items.length === 0) {
          const hint = opts.mine ? "(已限定本部门视图,试试不加 --mine)" : "";
          log.info(`"${query}" 没有搜索结果 ${hint}`);
          return;
        }

        const scopeLabel = opts.mine ? chalk.dim(" [我的部门视图]") : "";
        console.log(chalk.bold(`共 ${data.total} 个结果${scopeLabel}:\n`));
        for (const s of data.items) {
          const tags = s.tags.length > 0 ? chalk.cyan(` [${s.tags.join(", ")}]`) : "";
          console.log(`  ${chalk.green(s.name)}  ${chalk.white(s.display_name)}${tags}`);
          if (s.description) {
            console.log(`    ${chalk.dim(s.description.slice(0, 80))}`);
          }
          console.log(`    ${chalk.dim(`安装量: ${s.install_count}`)}`);
        }
        console.log();
        log.dim(`安装: hctctl skill add <name>`);
      } catch (e: any) {
        spinner.stop();
        log.error(`搜索失败: ${e.message}`);
      }
    });
}

