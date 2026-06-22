import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Command } from "commander";
import open from "open";
import ora from "ora";

import { clearToken, getToken, saveToken } from "../auth/credential-store.js";
import { warnIfRefreshExpiring } from "../auth/expiry-warn.js";
import { reportHctctlReady } from "../auth/ready-report.js";
import { api } from "../api/client.js";
import { getConfig } from "../utils/config.js";
import { log } from "../utils/logger.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf-8")) as { version: string };

/**
 * 判断当前环境能否唤起本地浏览器(best-effort,仅用于决定要不要顺带 open(),
 * 授权链接是无论如何都会先打印的)。
 *
 * Linux 上 DISPLAY 存在不等于用户真能看到弹窗:VNC / Xvfb / X11 转发到无 GUI 隧道
 * 都会留 DISPLAY 但 xdg-open 静默打开后用户看不到任何东西。所以 Linux 一律返回 false,
 * 让用户走"复制链接到浏览器"的路径。
 */
function canLaunchBrowser(): boolean {
  if (process.env.CI === "true") return false;
  if (process.env.SSH_CONNECTION) return false;
  if (process.platform === "linux") return false;
  return true;
}

/**
 * 实际跑飞书 OAuth 登录流程:打印授权 URL,可选打开浏览器,然后 poll backend 拿 token。
 * 成功 → saveToken + 返回 true;失败/超时 → 返回 false。
 *
 * 直接被 `hctctl auth login` 命令调用,也被 ensureAuthed() 在 add/install 命令首次无 token 时
 * 内联调用(Layer 3),让 Linux/SSH 用户不必单独跑 auth login。
 */
export async function runAuthLogin(opts: { browser: boolean } = { browser: true }): Promise<boolean> {
  const config = getConfig();
  const sessionId = crypto.randomUUID();
  const authUrl = `${config.apiBaseUrl}/api/auth/feishu?session_id=${sessionId}`;

  printManualInstructions(authUrl);

  if (opts.browser !== false && canLaunchBrowser()) {
    try {
      await open(authUrl);
    } catch {
      // 失败也无所谓,用户已经看到上方链接
    }
  }

  const spinner = ora("等待认证完成 (5 分钟内有效)...").start();

  for (let i = 0; i < 150; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    try {
      const resp = await fetch(`${config.apiBaseUrl}/api/auth/poll/${sessionId}`);
      if (resp.ok) {
        const data = (await resp.json()) as {
          status: string;
          access_token?: string;
          refresh_token?: string;
        };
        if (data.status === "ready" && data.access_token) {
          saveToken(data.access_token, data.refresh_token);
          spinner.stop();
          await reportHctctlReady({ source: "auth_login", hctctlVersion: pkg.version });
          log.success("登录成功!");
          return true;
        }
      }
    } catch {
      // Network error, keep polling
    }
  }

  spinner.stop();
  log.error("登录超时 (5 分钟未完成),请重试。");
  return false;
}

/**
 * 任何需要登录的命令开头调一下:本地有 token 就直接通过;没有就走完整登录流程。
 * 失败时 process.exit(1)。
 */
export async function ensureAuthed(): Promise<void> {
  if (getToken()) {
    // 顺手检查 refresh 是否快过期,提前提示用户(不阻塞流程)
    warnIfRefreshExpiring();
    return;
  }
  log.info("首次使用,需要登录飞书帐号(只此一次,登录后 90 天内静默续期)…");
  const ok = await runAuthLogin();
  if (!ok) {
    process.exit(1);
  }
}

export function registerAuthCommands(program: Command): void {
  const auth = program.command("auth").description("认证管理");

  auth
    .command("login")
    .description("通过飞书 OAuth 登录")
    .option("--no-browser", "不尝试打开浏览器,只打印授权链接(适合 SSH / Docker / 服务器)")
    .action(async (opts: { browser: boolean }) => {
      await runAuthLogin(opts);
    });

  auth
    .command("logout")
    .description("清除已保存的凭证")
    .action(() => {
      clearToken();
      log.success("已退出登录。");
    });

  auth
    .command("whoami")
    .description("显示当前用户信息")
    .action(async () => {
      const token = getToken();
      if (!token) {
        log.error("未登录,请先运行: hctctl auth login");
        return;
      }
      try {
        const resp = await api.get("/api/auth/me");
        if (!resp.ok) {
          log.error("登录已过期,请重新运行: hctctl auth login");
          return;
        }
        const user = (await resp.json()) as { name: string; email: string; role: string; department_id: number };
        console.log(`姓名:     ${user.name}`);
        console.log(`邮箱:     ${user.email || "N/A"}`);
        console.log(`角色:     ${user.role}`);
        console.log(`部门 ID:  ${user.department_id}`);
        warnIfRefreshExpiring();
      } catch (e: any) {
        log.error(`请求失败: ${e.message}`);
      }
    });
}

function printManualInstructions(authUrl: string): void {
  // 显式分隔行,链接独立一行,方便用户在终端里双击或三击全选
  console.log("");
  console.log("┌─ 请在浏览器中打开下面的链接完成飞书授权 ──────────────────");
  console.log("│");
  console.log(`│  ${authUrl}`);
  console.log("│");
  console.log("│  授权成功后本终端会自动检测到登录状态,无需任何额外操作。");
  console.log("└────────────────────────────────────────────────────────────");
  console.log("");
}

