import { Command } from "commander";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import ora from "ora";

import { api } from "../../api/client.js";
import { getToken } from "../../auth/credential-store.js";
import { log } from "../../utils/logger.js";
import { checkForUpdates } from "../../utils/updater.js";

function collectFiles(dirPath: string): { skillMd: string; files: Record<string, string> } | null {
  const skillMdPath = join(dirPath, "SKILL.md");
  if (!existsSync(skillMdPath)) {
    return null;
  }

  const skillMd = readFileSync(skillMdPath, "utf-8");
  const files: Record<string, string> = {};

  const entries = readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name === "SKILL.md") continue;
    if (entry.name.startsWith(".")) continue;
    const filePath = join(dirPath, entry.name);
    const stat = statSync(filePath);
    if (stat.size > 512 * 1024) continue;
    files[entry.name] = readFileSync(filePath, "utf-8");
  }

  return { skillMd, files };
}

function extractSkillName(content: string, dirName: string): string {
  const nameMatch = content.match(/^#\s+(.+)/m);
  if (nameMatch) {
    return nameMatch[1].trim().toLowerCase().replace(/\s+/g, "-");
  }
  return dirName;
}

export function registerSkillPublishCommand(program: Command): void {
  program
    .command("publish <path>")
    .description("发布技能到 Skills Hub (需要先登录)")
    .option("--name <name>", "技能名称 (默认从 SKILL.md 提取)")
    .action(async (dirPath: string, opts: { name?: string }) => {
      // 关键命令:发版前强制刷新版本检查,避免老 CLI 用错的 publish 协议
      await checkForUpdates({ force: true });

      const token = getToken();
      if (!token) {
        log.error("未登录，请先运行: hctctl auth login");
        return;
      }

      const resolvedPath = resolve(dirPath);
      if (!existsSync(resolvedPath)) {
        log.error(`路径不存在: ${resolvedPath}`);
        return;
      }

      const collected = collectFiles(resolvedPath);
      if (!collected) {
        log.error(`目录中未找到 SKILL.md: ${resolvedPath}`);
        log.dim("  技能目录必须包含 SKILL.md 文件");
        return;
      }

      const dirName = basename(resolvedPath);
      const skillName = opts.name || extractSkillName(collected.skillMd, dirName);

      const spinner = ora(`正在上传技能 ${skillName}...`).start();

      try {
        const uploadResp = await api.post("/api/skills/upload", {
          name: skillName,
          content: collected.skillMd,
          files_json: Object.keys(collected.files).length > 0 ? collected.files : undefined,
        });

        if (!uploadResp.ok) {
          spinner.stop();
          const err = (await uploadResp.json().catch(() => ({}))) as { detail?: string };
          log.error(err.detail || "上传失败");
          return;
        }

        spinner.text = "正在提交审核...";

        const submitResp = await api.post(`/api/skills/${skillName}/submit`);
        if (!submitResp.ok) {
          spinner.stop();
          const err = (await submitResp.json().catch(() => ({}))) as { detail?: string };
          log.warn(`上传成功，但提交审核失败: ${err.detail || "未知错误"}`);
          log.dim("  你可以稍后在 Web 界面手动提交审核");
          return;
        }

        spinner.stop();
        log.success(`技能 ${skillName} 已上传并提交审核!`);
        log.dim("  审核通过后将对所有用户可见");
        log.dim(`  查看状态: hctctl skill info ${skillName}`);
      } catch (e: any) {
        spinner.stop();
        log.error(`发布失败: ${e.message}`);
      }
    });
}
