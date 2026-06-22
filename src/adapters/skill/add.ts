import { Command } from "commander";
import ora from "ora";

import { api } from "../../api/client.js";
import { ensureAuthed } from "../../commands/auth.js";
import { installSkill, SkillAlreadyInstalledError } from "./installer.js";
import { detectAgents } from "../agent-detector.js";
import { GITHUB_REPO } from "../../utils/config.js";
import { log } from "../../utils/logger.js";
import { checkForUpdates, autoSelfUpdate } from "../../utils/updater.js";

export function registerSkillAddCommand(program: Command): void {
  program
    .command("add <name>")
    .description("安装技能 (例: hctctl skill add lark-doc)")
    .option("-g, --global", "全局安装到 ~/.claude/skills/ (默认)")
    .option("--project", "安装到当前项目目录 (./.claude/skills/)")
    .option("--agent <agent>", "指定 agent (默认 claude-code, 用 * 安装到所有)")
    .action(async (name: string, opts: { global?: boolean; project?: boolean; agent?: string }) => {
      await ensureAuthed();
      // 装新东西前先把 hctctl 自身升到最新版(节流 30 分钟)
      await autoSelfUpdate();
      // 关键命令:强制刷新版本检查,确保用户在装新东西时能立刻看到 CLI 升级提示
      await checkForUpdates({ force: true });

      const spinner = ora(`正在获取技能 ${name}...`).start();

      try {
        const resp = await api.get(`/api/skills/${name}/content`);

        if (!resp.ok) {
          spinner.stop();
          const err = (await resp.json().catch(() => ({}))) as { detail?: string };
          log.error(err.detail || `未找到技能: ${name}`);
          return;
        }

        const data = (await resp.json()) as {
          name: string;
          content: string;
          content_hash: string;
          files_json?: Record<string, string>;
          version?: string;
        };
        spinner.text = "正在安装...";

        const agents = detectAgents(opts.agent);
        if (agents.length === 0 && !opts.project) {
          spinner.stop();
          log.warn("未检测到 AI Agent。请确保已安装 Claude Code。");
          return;
        }

        const dirs = installSkill(name, data.content, data.content_hash, "registry", {
          project: opts.project,
          agentFilter: opts.agent,
          files: data.files_json,
          version: data.version,
          mode: "install",
        });

        await api.post(`/api/skills/${name}/install`, { source: "cli", version: data.version }).catch(() => {});

        spinner.stop();
        const versionLabel = data.version ? ` v${data.version}` : "";
        log.success(`已安装 ${name}${versionLabel}`);
        for (const dir of dirs) {
          log.dim(`  -> ${dir}`);
        }
        if (!opts.project) {
          log.dim(`  Agent: ${agents.map((a) => a.name).join(", ")}`);
        }
        log.dim(`  仓库: ${GITHUB_REPO}`);
      } catch (e: any) {
        spinner.stop();
        if (e instanceof SkillAlreadyInstalledError) {
          log.warn(`${name} 已存在,未做任何修改`);
          log.dim(`  路径: ${e.path}`);
          log.dim(`  如需升级到最新版,请运行: hctctl skill update ${name}`);
          return;
        }
        log.error(`安装失败: ${e.message}`);
      }
    });
}
