import { Command } from "commander";

import { registerSkillAddCommand } from "./add.js";
import { registerSkillRemoveCommand } from "./remove.js";
import { registerSkillListCommand } from "./list.js";
import { registerSkillSearchCommand } from "./search.js";
import { registerSkillInfoCommand } from "./info.js";
import { registerSkillUpdateCommand } from "./update.js";
import { registerSkillPublishCommand } from "./publish.js";

export function makeSkillCommand(): Command {
  const skill = new Command("skill").description("管理 Agent 技能 (skill)");
  registerSkillAddCommand(skill);
  registerSkillRemoveCommand(skill);
  registerSkillListCommand(skill);
  registerSkillSearchCommand(skill);
  registerSkillInfoCommand(skill);
  registerSkillUpdateCommand(skill);
  registerSkillPublishCommand(skill);
  return skill;
}
