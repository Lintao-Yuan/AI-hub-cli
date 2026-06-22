import { Command } from "commander";
import ora from "ora";

import { api } from "../../api/client.js";
import { getInstalledSkills, installSkill } from "./installer.js";
import { log } from "../../utils/logger.js";
import { checkForUpdates, autoSelfUpdate } from "../../utils/updater.js";

export function registerSkillUpdateCommand(program: Command): void {
  program
    .command("update [name]")
    .description("更新已安装的技能 (或指定某个技能)")
    .action(async (name?: string) => {
      // 更新 skill 前先把 hctctl 自身升到最新版
      await autoSelfUpdate();
      // 关键命令:强制刷新,顺手提示 CLI 也升级
      await checkForUpdates({ force: true });

      const installed = getInstalledSkills();
      if (installed.length === 0) {
        log.info("暂无已安装的技能。");
        return;
      }

      const spinner = ora("正在检查更新...").start();

      try {
        const resp = await api.get("/api/skills/manifest");
        if (resp.status === 404) {
          spinner.stop();
          log.warn("后端 manifest 端点尚未上线 (/api/skills/manifest)");
          log.dim("  当前 'skill update' 暂不可用,等下一版后端发布后即可使用。");
          log.dim("  临时方案: hctctl skill remove <name> && hctctl skill add <name>");
          return;
        }
        if (!resp.ok) {
          spinner.stop();
          log.error(`获取 manifest 失败 (HTTP ${resp.status})`);
          return;
        }

        const manifest = ((await resp.json()) as { skills: Record<string, string> }).skills;
        const toUpdate = installed.filter((s) => {
          if (name && s.name !== name) return false;
          if (s.source === "github") return false;
          const remoteHash = manifest[s.name];
          return remoteHash && remoteHash !== s.contentHash;
        });

        if (toUpdate.length === 0) {
          spinner.stop();
          log.success("所有技能已是最新版本。");
          return;
        }

        spinner.text = `正在更新 ${toUpdate.length} 个技能...`;

        let updated = 0;
        for (const skill of toUpdate) {
          const contentResp = await api.get(`/api/skills/${skill.name}/content`);
          if (!contentResp.ok) continue;

          const data = (await contentResp.json()) as {
            content: string;
            content_hash: string;
            files_json?: Record<string, string>;
            version?: string;
          };
          installSkill(skill.name, data.content, data.content_hash, "registry", {
            files: data.files_json,
            version: data.version,
            mode: "update",
          });
          updated++;
          const oldVer = skill.version ? `v${skill.version}` : "?";
          const newVer = data.version ? `v${data.version}` : "?";
          log.dim(`  已更新: ${skill.name}  ${oldVer} → ${newVer}`);
        }

        spinner.stop();
        log.success(`${updated} 个技能已更新。`);
      } catch (e: any) {
        spinner.stop();
        log.error(`更新失败: ${e.message}`);
      }
    });
}
