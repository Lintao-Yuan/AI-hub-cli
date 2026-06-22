/**
 * skillshct legacy shim — ships inside the hctctl package.
 *
 * 老用户敲 `skillshct <subcmd>` 时,先打弃用横幅,再翻译成等价的 hctctl 命令转调。
 * 安装 hctctl 时会**同时**注册 hctctl 和 skillshct 两个 binary。
 */

import { spawnSync } from "node:child_process";

const YELLOW = "\x1b[33m";
const RED = "\x1b[31m";
const CYAN = "\x1b[36m";
const DIM = "\x1b[90m";
const RESET = "\x1b[0m";

const args = process.argv.slice(2);

function printBanner(): void {
  process.stderr.write(`\n${YELLOW}┌─────────────────────────────────────────────────────────────┐${RESET}\n`);
  process.stderr.write(`${YELLOW}│${RESET}  ⚠  ${YELLOW}skillshct 已重命名为 hctctl,请改用 hctctl${RESET}                  ${YELLOW}│${RESET}\n`);
  process.stderr.write(`${YELLOW}│${RESET}                                                             ${YELLOW}│${RESET}\n`);
  process.stderr.write(`${YELLOW}│${RESET}  本次会自动转调 hctctl 完成你的请求。                       ${YELLOW}│${RESET}\n`);
  process.stderr.write(`${YELLOW}│${RESET}  下次请直接用 ${CYAN}hctctl ...${RESET}                                    ${YELLOW}│${RESET}\n`);
  process.stderr.write(`${YELLOW}└─────────────────────────────────────────────────────────────┘${RESET}\n\n`);
}

function translate(input: string[]): string[] {
  if (input.length === 0) return [];
  const head = input[0];
  const rest = input.slice(1);

  if (head === "auth" || head === "self-update" || head === "--version" || head === "-V" || head === "--help" || head === "-h") {
    return input;
  }

  if (head === "add") {
    const skillFlagIdx = rest.indexOf("--skill");
    if (skillFlagIdx >= 0 && skillFlagIdx + 1 < rest.length) {
      const name = rest[skillFlagIdx + 1];
      const otherFlags = rest.filter((_, i) => i !== skillFlagIdx && i !== skillFlagIdx + 1);
      const filtered = otherFlags.filter((a, i) => !(i === 0 && !a.startsWith("-")));
      return ["skill", "add", name, ...filtered];
    }
    return ["skill", "add", ...rest];
  }

  if (["list", "ls", "search", "info", "remove", "rm", "update", "publish"].includes(head)) {
    return ["skill", head, ...rest];
  }

  return input;
}

function main(): void {
  printBanner();
  const translated = translate(args);
  process.stderr.write(`${DIM}→ hctctl ${translated.join(" ")}${RESET}\n\n`);

  const result = spawnSync("hctctl", translated, { stdio: "inherit", shell: true });
  if (result.error || result.status === 127) {
    process.stderr.write(`\n${RED}✗ 找不到 hctctl 命令${RESET}\n`);
    process.stderr.write(`  请确认 hctctl 已安装。\n\n`);
    process.exit(127);
  }
  process.exit(result.status ?? 1);
}

main();
