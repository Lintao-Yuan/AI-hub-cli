import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface AgentInfo {
  name: string;
  skillsDir: string;
}

const ALL_AGENTS: AgentInfo[] = [
  { name: "Claude Code", skillsDir: join(homedir(), ".claude", "skills") },
  { name: "Codex", skillsDir: join(homedir(), ".codex", "skills") },
  { name: "GitHub Copilot", skillsDir: join(homedir(), ".agents", "skills") },
  { name: "Windsurf", skillsDir: join(homedir(), ".windsurf", "skills") },
  // NOTE: Cursor 不直接读自己的 ~/.cursor/skills/ — 它通过 Settings 的
  // "Include third-party Plugins, Skills, and other configs" toggle
  // 自动从 ~/.claude/skills/ 和 ~/.codex/skills/ 导入。所以这里不再为
  // Cursor 单独写文件,避免同名 skill 多份漂移。
];

export function detectAgents(agentFilter?: string): AgentInfo[] {
  let candidates: AgentInfo[];

  if (!agentFilter || agentFilter === "*") {
    // 一键三装的默认行为:写到所有本机检测得到的 Agent。
    candidates = ALL_AGENTS;
  } else if (agentFilter === "claude-code") {
    candidates = ALL_AGENTS.filter((a) => a.name === "Claude Code");
  } else {
    candidates = ALL_AGENTS.filter(
      (a) => a.name.toLowerCase().includes(agentFilter.toLowerCase()),
    );
  }

  return candidates.filter((a) => {
    const parentDir = join(a.skillsDir, "..");
    return existsSync(parentDir);
  });
}

export function getInstallTargets(agentFilter?: string): string[] {
  return detectAgents(agentFilter).map((a) => a.skillsDir);
}
