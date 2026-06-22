import chalk from "chalk";
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { getConfig, getUpdateState, setUpdateState, REGISTRY_URL } from "./config.js";

const PKG_NAME = "hctctl";
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

function resolveNpmBinary(): string {
  const candidates = process.platform === "win32"
    ? ["C:\\Users\\Lintao.Yuan\\nodejs\\npm.cmd", "npm.cmd", "npm.exe", "npm"]
    : ["/opt/homebrew/bin/npm", "/usr/local/bin/npm", "/opt/homebrew/bin/corepack", "/usr/local/bin/corepack", "npm"];
  for (const candidate of candidates) {
    if ((candidate.includes("/") || candidate.includes("\\")) && existsSync(candidate)) return candidate;
  }
  return candidates[candidates.length - 1];
}

function buildGlobalInstallCommand(registry: string): string {
  const npmBin = resolveNpmBinary();
  if (npmBin.endsWith("corepack")) {
    return `${npmBin} npm install -g ${PKG_NAME} --registry=${registry}`;
  }
  return `${npmBin} install -g ${PKG_NAME} --registry=${registry}`;
}

function getCurrentVersion(): string {
  try {
    const __dirname = dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf-8"));
    return pkg.version || "0.0.0";
  } catch {
    return "0.0.0";
  }
}

async function fetchLatestVersion(): Promise<string | null> {
  const config = getConfig();
  const url = `${config.registryUrl}/${PKG_NAME}/latest`;
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { version?: string };
    return data.version || null;
  } catch {
    return null;
  }
}

function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
  }
  return 0;
}

export async function checkForUpdates(opts?: { force?: boolean }): Promise<void> {
  const force = opts?.force === true;
  try {
    const state = getUpdateState();
    const now = Date.now();

    // 非 force:24h 内用缓存
    // force: 跳过缓存,直接 fetch 最新版本(关键命令使用,确保通知不延迟)
    if (!force && now - state.lastCheck < CHECK_INTERVAL_MS) {
      if (state.latestVersion) {
        const current = getCurrentVersion();
        if (compareVersions(current, state.latestVersion) < 0) {
          printUpdateBanner(current, state.latestVersion);
        }
      }
      return;
    }

    const latest = await fetchLatestVersion();
    if (latest) {
      // 成功拉到 → 更新缓存
      setUpdateState({ lastCheck: now, latestVersion: latest });
      const current = getCurrentVersion();
      if (compareVersions(current, latest) < 0) {
        printUpdateBanner(current, latest);
      }
    } else if (force && state.latestVersion) {
      // force 模式 fetch 失败 → 兜底用上次成功的缓存,避免网络抖动让用户错过提示
      const current = getCurrentVersion();
      if (compareVersions(current, state.latestVersion) < 0) {
        printUpdateBanner(current, state.latestVersion);
      }
    }
    // 其他失败情况(非 force 且无缓存):静默,不打扰用户
  } catch {
    // Silent
  }
}

function printUpdateBanner(current: string, latest: string): void {
  console.log();
  console.log(chalk.yellow("┌───────────────────────────────────────────────┐"));
  console.log(chalk.yellow("│") + `  有新版本可用: ${chalk.gray(current)} → ${chalk.green(latest)}` + " ".repeat(Math.max(0, 20 - current.length - latest.length)) + chalk.yellow("│"));
  console.log(chalk.yellow("│") + `  运行 ${chalk.cyan("hctctl self-update")} 更新` + " ".repeat(13) + chalk.yellow("│"));
  console.log(chalk.yellow("└───────────────────────────────────────────────┘"));
  console.log();
}

export function selfUpdate(): void {
  const config = getConfig();
  const registry = config.registryUrl || REGISTRY_URL;
  console.log(chalk.blue(`正在从 ${registry} 更新 ${PKG_NAME}...`));
  try {
    execSync(buildGlobalInstallCommand(registry), { stdio: "inherit" });
    console.log(chalk.green("更新成功！"));
  } catch {
    console.error(chalk.red("更新失败，请手动运行:"));
    console.error(chalk.cyan(`  npm install -g ${PKG_NAME} --registry=${registry}`));
  }
}

/**
 * 自动升级:在用户跑 skill add / skill update / web 协议安装前调用,
 * 检测到本地版本落后就直接跑 npm i -g 把 hctctl 装到最新版。
 *
 * 节流:每次成功升级后 30 分钟内不再跑(避免连续操作时反复 npm install)。
 * 失败容忍:任何步骤抛错都吞掉,不能影响主动作。
 *
 * 注意:本次进程仍然跑老代码,新版只对下次 hctctl 调用生效。
 */
const SELF_UPDATE_THROTTLE_MS = 30 * 60 * 1000;

interface SelfUpdateLogger {
  info: (m: string) => void;
  success: (m: string) => void;
  warn: (m: string) => void;
  dim: (m: string) => void;
}

const defaultLogger: SelfUpdateLogger = {
  info: (m) => console.log(chalk.blue(m)),
  success: (m) => console.log(chalk.green(m)),
  warn: (m) => console.log(chalk.yellow(m)),
  dim: (m) => console.log(chalk.gray(m)),
};

export async function autoSelfUpdate(opts?: {
  quiet?: boolean;
  logger?: SelfUpdateLogger;
}): Promise<{ updated: boolean; from?: string; to?: string }> {
  const logger = opts?.logger ?? defaultLogger;
  const quiet = opts?.quiet === true;
  try {
    const state = getUpdateState();
    const now = Date.now();

    // 30 分钟节流:刚跑过就不再重复 npm i
    if (state.lastSelfUpdate && now - state.lastSelfUpdate < SELF_UPDATE_THROTTLE_MS) {
      return { updated: false };
    }

    const latest = await fetchLatestVersion();
    if (!latest) {
      // 拿不到 registry 信息就跳过,不阻塞主动作
      return { updated: false };
    }

    const current = getCurrentVersion();
    if (compareVersions(current, latest) >= 0) {
      // 已是最新,刷一下 lastCheck 防止下次又跑
      setUpdateState({ lastCheck: now, latestVersion: latest, lastSelfUpdate: state.lastSelfUpdate });
      return { updated: false };
    }

    // 需要升级
    const config = getConfig();
    const registry = config.registryUrl || REGISTRY_URL;
    logger.info(`检测到 hctctl 新版本 ${current} → ${latest},正在自动升级...`);
    try {
      execSync(buildGlobalInstallCommand(registry), {
        stdio: quiet ? "pipe" : "inherit",
        timeout: 60_000,
      });
      setUpdateState({ lastCheck: now, latestVersion: latest, lastSelfUpdate: now });
      logger.success(`hctctl 已升级到 ${latest}(下次调用生效)`);
      return { updated: true, from: current, to: latest };
    } catch (e: any) {
      logger.warn(`hctctl 自动升级失败,继续执行当前操作`);
      logger.dim(`  手动升级: npm install -g ${PKG_NAME} --registry=${registry}`);
      if (e?.message) logger.dim(`  原因: ${String(e.message).split("\n")[0]}`);
      return { updated: false };
    }
  } catch {
    // 兜底:无论如何不能让 self-update 影响主流程
    return { updated: false };
  }
}
