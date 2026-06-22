import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { getInstallTargets } from "../agent-detector.js";
import { ensureConfigDir, getConfigDir } from "../../utils/config.js";

export interface InstalledSkill {
  name: string;
  contentHash: string;
  installedAt: string;
  source: string;
  version?: string;
}

function getInstalledSkillsFile(): string {
  return join(getConfigDir(), "installed-skills.json");
}

function writeFileEnsuringDir(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf-8");
}

export class SkillAlreadyInstalledError extends Error {
  constructor(public readonly skillName: string, public readonly path: string) {
    super(`skill ${skillName} 已存在 (${path}),请使用 hctctl skill update ${skillName} 更新`);
    this.name = "SkillAlreadyInstalledError";
  }
}

export function installSkill(
  name: string,
  content: string,
  contentHash: string,
  source: string,
  options?: {
    project?: boolean;
    agentFilter?: string;
    files?: Record<string, string>;
    version?: string;
    /** 'install' 模式遇到已装目录抛错;'update' 模式 rm-rf 覆盖。默认 'install' */
    mode?: "install" | "update";
  },
): string[] {
  const installed: string[] = [];
  const mode = options?.mode ?? "install";

  const writeTo = (skillDir: string) => {
    if (existsSync(skillDir)) {
      if (mode === "install") {
        throw new SkillAlreadyInstalledError(name, skillDir);
      }
      // update: rm-rf 后重写,避免新版删掉的文件留作 stale leftover
      rmSync(skillDir, { recursive: true, force: true });
    }
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, "SKILL.md"), content, "utf-8");
    if (options?.files) {
      for (const [filename, fileContent] of Object.entries(options.files)) {
        writeFileEnsuringDir(join(skillDir, filename), fileContent);
      }
    }
    installed.push(skillDir);
  };

  if (options?.project) {
    writeTo(resolve(process.cwd(), ".claude", "skills", name));
  } else {
    const targets = getInstallTargets(options?.agentFilter);
    for (const skillsDir of targets) {
      writeTo(join(skillsDir, name));
    }
  }

  updateInstalledList(name, contentHash, source, options?.version);
  return installed;
}

export function removeSkill(name: string, options?: { project?: boolean; agentFilter?: string }): string[] {
  const removed: string[] = [];

  if (options?.project) {
    const skillDir = resolve(process.cwd(), ".claude", "skills", name);
    if (existsSync(skillDir)) {
      rmSync(skillDir, { recursive: true, force: true });
      removed.push(skillDir);
    }
  } else {
    const targets = getInstallTargets(options?.agentFilter);
    for (const skillsDir of targets) {
      const skillDir = join(skillsDir, name);
      if (existsSync(skillDir)) {
        rmSync(skillDir, { recursive: true, force: true });
        removed.push(skillDir);
      }
    }
  }

  removeFromInstalledList(name);
  return removed;
}

export function getInstalledSkills(): InstalledSkill[] {
  const file = getInstalledSkillsFile();
  if (!existsSync(file)) return [];
  try {
    return JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    return [];
  }
}

export function listLocalSkills(): { name: string; path: string }[] {
  const skillsDir = join(homedir(), ".claude", "skills");
  if (!existsSync(skillsDir)) return [];

  const entries = readdirSync(skillsDir, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory())
    .filter((e) => existsSync(join(skillsDir, e.name, "SKILL.md")))
    .map((e) => ({ name: e.name, path: join(skillsDir, e.name) }));
}

function updateInstalledList(name: string, contentHash: string, source: string, version?: string): void {
  ensureConfigDir();
  const file = getInstalledSkillsFile();
  const list = getInstalledSkills().filter((s) => s.name !== name);
  list.push({ name, contentHash, installedAt: new Date().toISOString(), source, version });
  writeFileSync(file, JSON.stringify(list, null, 2));
}

function removeFromInstalledList(name: string): void {
  ensureConfigDir();
  const file = getInstalledSkillsFile();
  const list = getInstalledSkills().filter((s) => s.name !== name);
  writeFileSync(file, JSON.stringify(list, null, 2));
}
