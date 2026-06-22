import { Command } from "commander";

import { log } from "../utils/logger.js";

/**
 * Soft-migration aliases for the pre-2.0 flat skill commands.
 *
 * These hidden top-level commands forward to `skill <subcmd>` after printing
 * a deprecation warning. They will be removed in a future major version.
 */
export function registerLegacyAliases(program: Command): void {
  const skillCmd = program.commands.find((c) => c.name() === "skill");
  if (!skillCmd) return;

  const forward = async (sub: string, argv: string[]): Promise<void> => {
    const child = skillCmd.commands.find((c) => c.name() === sub || c.aliases().includes(sub));
    if (!child) {
      log.error(`内部错误: 找不到子命令 'skill ${sub}'`);
      return;
    }
    await child.parseAsync(argv, { from: "user" });
  };

  const warn = (legacy: string, modern: string): void => {
    log.warn(`'${legacy}' 已弃用,请使用 '${modern}'`);
  };

  // skillshct add --skill <name> [opts]   →   hctctl skill add <name> [opts]
  program
    .command("add [legacyRepo]", { hidden: true })
    .option("--skill <name>")
    .option("-g, --global")
    .option("--project")
    .option("--agent <agent>")
    .action(async (_legacyRepo: string | undefined, opts: any) => {
      warn("hctctl add --skill <name>", "hctctl skill add <name>");
      if (!opts.skill) {
        log.error("缺少 --skill <name>");
        return;
      }
      const argv: string[] = [opts.skill];
      if (opts.global) argv.push("-g");
      if (opts.project) argv.push("--project");
      if (opts.agent) argv.push("--agent", opts.agent);
      await forward("add", argv);
    });

  // skillshct list   →   hctctl skill list
  program
    .command("list", { hidden: true })
    .alias("ls")
    .action(async () => {
      warn("hctctl list", "hctctl skill list");
      await forward("list", []);
    });

  // skillshct search <query>   →   hctctl skill search <query>
  program
    .command("search <query>", { hidden: true })
    .action(async (query: string) => {
      warn("hctctl search <q>", "hctctl skill search <q>");
      await forward("search", [query]);
    });

  // skillshct info <name>   →   hctctl skill info <name>
  program
    .command("info <name>", { hidden: true })
    .action(async (name: string) => {
      warn("hctctl info <name>", "hctctl skill info <name>");
      await forward("info", [name]);
    });

  // skillshct remove <name>   →   hctctl skill remove <name>
  program
    .command("remove <name>", { hidden: true })
    .alias("rm")
    .option("--project")
    .option("--agent <agent>")
    .action(async (name: string, opts: any) => {
      warn("hctctl remove <name>", "hctctl skill remove <name>");
      const argv: string[] = [name];
      if (opts.project) argv.push("--project");
      if (opts.agent) argv.push("--agent", opts.agent);
      await forward("remove", argv);
    });

  // skillshct update [name]   →   hctctl skill update [name]
  program
    .command("update [name]", { hidden: true })
    .action(async (name?: string) => {
      warn("hctctl update [name]", "hctctl skill update [name]");
      await forward("update", name ? [name] : []);
    });

  // skillshct publish <path>   →   hctctl skill publish <path>
  program
    .command("publish <path>", { hidden: true })
    .option("--name <name>")
    .action(async (path: string, opts: any) => {
      warn("hctctl publish <path>", "hctctl skill publish <path>");
      const argv: string[] = [path];
      if (opts.name) argv.push("--name", opts.name);
      await forward("publish", argv);
    });
}
