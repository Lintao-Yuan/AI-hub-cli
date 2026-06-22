import { Command } from "commander";
import chalk from "chalk";
import ora from "ora";

import { api } from "../../api/client.js";
import { log } from "../../utils/logger.js";

export function registerSkillInfoCommand(program: Command): void {
  program
    .command("info <name>")
    .description("查看技能详情")
    .action(async (name: string) => {
      const spinner = ora("获取中...").start();
      try {
        const resp = await api.get(`/api/skills/${name}`);
        if (!resp.ok) {
          spinner.stop();
          log.error(`技能 '${name}' 未找到`);
          return;
        }

        const s = (await resp.json()) as {
          name: string;
          display_name: string;
          description: string | null;
          status: string;
          install_count: number;
          tags: string[];
          created_at: string;
          updated_at: string;
        };
        spinner.stop();

        console.log(chalk.bold(s.display_name) + chalk.dim(` (${s.name})`));
        if (s.description) console.log(`\n${s.description}`);
        console.log();
        console.log(`状态:     ${s.status}`);
        console.log(`安装量:   ${s.install_count}`);
        if (s.tags.length > 0) console.log(`标签:     ${s.tags.join(", ")}`);
        console.log(`更新时间: ${new Date(s.updated_at).toLocaleDateString("zh-CN")}`);
        console.log();
        log.dim(`安装: hctctl skill add ${name}`);
      } catch (e: any) {
        spinner.stop();
        log.error(`请求失败: ${e.message}`);
      }
    });
}
