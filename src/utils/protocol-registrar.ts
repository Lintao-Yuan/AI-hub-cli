/**
 * hctctl install-protocol — register the `hctctl://` URL scheme so browsers
 * can invoke `hctctl handle <url>` for one-click MCP / skill deploys.
 *
 *  - Windows: write three keys under HKCU\Software\Classes\hctctl\* (no admin needed)
 *  - macOS:   create a minimal .app bundle in ~/Library/Application Support and register via lsregister
 *  - Linux:   not supported in v1, prints a polite message
 *
 * Mirror command `hctctl uninstall-protocol` reverses the action.
 */

import { Command } from "commander";
import spawn from "cross-spawn";
import {
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

import { log } from "./logger.js";

// ── helpers ─────────────────────────────────────────────────────────

function hctctlBinary(): string {
  // process.execPath is node;
  // For a globally-installed npm package, the actual bin shim lives near node_modules/.bin/hctctl(.cmd).
  // Easiest portable approach: rely on PATH and let the OS resolve `hctctl`.
  return platform() === "win32" ? "hctctl.cmd" : "hctctl";
}

// ── Windows ─────────────────────────────────────────────────────────

const WIN_LAUNCHER_VBS = join(homedir(), ".hctctl", "silent-launcher.vbs");
const WIN_LAUNCHER_CMD = join(homedir(), ".hctctl", "silent-launcher.cmd");

function registerWindows(): void {
  // 找 hctctl.cmd 绝对路径
  let bin = "hctctl.cmd";
  try {
    const r = execSync("where hctctl.cmd", { stdio: "pipe", windowsHide: true })
      .toString()
      .trim()
      .split(/\r?\n/)[0];
    if (r) bin = r;
  } catch {
    /* 用裸名字兜底 */
  }

  mkdirSync(join(homedir(), ".hctctl"), { recursive: true });

  // 中转 .cmd 文件 — 最稳的姿势:cmd 自己解析 %1,不掺和 vbs/cmd 引号嵌套
  const cmdContent =
    `@echo off\r\n` +
    `"${bin}" handle "%~1"\r\n`;
  writeFileSync(WIN_LAUNCHER_CMD, cmdContent, "utf-8");

  // VBS launcher: 调 .cmd, 隐藏窗口, 不阻塞
  const vbsContent = [
    `' hctctl silent protocol launcher (auto-generated, do not edit)`,
    `On Error Resume Next`,
    `Set sh = CreateObject("WScript.Shell")`,
    `If WScript.Arguments.Count = 0 Then WScript.Quit`,
    `url = WScript.Arguments(0)`,
    `cmdPath = "${WIN_LAUNCHER_CMD.replace(/"/g, '""')}"`,
    `cmd = """" & cmdPath & """ """ & url & """"`,
    `sh.Run cmd, 0, False`,
    ``,
  ].join("\r\n");
  writeFileSync(WIN_LAUNCHER_VBS, vbsContent, "utf-8");

  // 注册表命令: wscript.exe + vbs 路径
  const regCmd = `wscript.exe "${WIN_LAUNCHER_VBS}" "%1"`;

  const regCommands = [
    `reg add "HKCU\\Software\\Classes\\hctctl" /ve /t REG_SZ /d "URL:hctctl Protocol" /f`,
    `reg add "HKCU\\Software\\Classes\\hctctl" /v "URL Protocol" /t REG_SZ /d "" /f`,
    `reg add "HKCU\\Software\\Classes\\hctctl\\shell\\open\\command" /ve /t REG_SZ /d "${regCmd.replace(/"/g, '\\"')}" /f`,
  ];

  for (const c of regCommands) {
    try {
      execSync(c, { stdio: "pipe", windowsHide: true });
    } catch (e: any) {
      throw new Error(`reg add 失败: ${e.message}`);
    }
  }
}

function unregisterWindows(): void {
  try {
    execSync(`reg delete "HKCU\\Software\\Classes\\hctctl" /f`, {
      stdio: "pipe",
      windowsHide: true,
    });
  } catch {
    /* may not exist */
  }
  try {
    if (existsSync(WIN_LAUNCHER_VBS)) rmSync(WIN_LAUNCHER_VBS);
    if (existsSync(WIN_LAUNCHER_CMD)) rmSync(WIN_LAUNCHER_CMD);
  } catch {
    /* best-effort */
  }
}

// ── macOS ───────────────────────────────────────────────────────────

const MAC_APP_DIR = join(
  homedir(),
  "Library",
  "Application Support",
  "hctctl",
  "hctctl-launcher.app"
);

function registerMacOS(): void {
  // ── Strategy ──────────────────────────────────────────────────────
  // macOS sends custom-scheme URLs via Apple Events, NOT as $1 args.
  // A plain bash-script .app cannot receive them.  We therefore:
  //   1. Write an AppleScript source that handles `on open location`.
  //   2. Compile it with `osacompile` into a real .app (applet).
  //   3. Patch the compiled Info.plist with the URL scheme.
  //   4. Re-sign & register with LaunchServices.
  //
  // Inside the handler we use `curl` for network requests instead of
  // Node's `fetch()`.  Reason: macOS curl links against Apple's
  // CFNetwork which respects system proxy / PAC settings.  Node's
  // libuv uses raw POSIX sockets and fails with EHOSTUNREACH when
  // the .app is launched by LaunchServices in corporate proxy / VPN
  // environments.  `node` is only used for local JSON parsing and
  // file writes — no network needed.
  // ─────────────────────────────────────────────────────────────────

  // Resolve paths dynamically
  let hctctlPath: string;
  let nodePath: string;
  try {
    hctctlPath = execSync("which hctctl", { stdio: "pipe" }).toString().trim();
  } catch {
    hctctlPath = "hctctl"; // fallback to PATH
  }
  try {
    nodePath = execSync("which node", { stdio: "pipe" }).toString().trim();
  } catch {
    nodePath = "node";
  }

  // Clean up any previous .app
  if (existsSync(MAC_APP_DIR)) {
    rmSync(MAC_APP_DIR, { recursive: true, force: true });
  }

  // Write AppleScript source
  const scriptDir = join(homedir(), ".hctctl");
  mkdirSync(scriptDir, { recursive: true });
  const scriptPath = join(scriptDir, "launcher.applescript");

  // The AppleScript uses curl for HTTP (works with macOS system proxy)
  // and node only for local JSON parsing + file writes.
  const appleScript = `on open location theURL
\tdo shell script "` +
    `HCTCTL='${hctctlPath}'; ` +
    `NODE='${nodePath}'; ` +
    `export PATH=\"/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/opt/homebrew/sbin:/usr/local/sbin:$PATH\"; ` +
    `LOG=$HOME/.hctctl/handle.log; ` +
    `CONFIG=$HOME/.hctctl/config.json; ` +
    `CREDS=$HOME/.hctctl/credentials.json; ` +
    `URL='" & theURL & "'; ` +

    // Parse URL with node (local only, no network)
    `PARSED=$($NODE -e \\"` +
      `const u=new URL(process.argv[1].replace('hctctl://','https://x/'));` +
      `const t=u.searchParams.get('type')||'skill';` +
      `const p=JSON.parse(Buffer.from(u.searchParams.get('payload')||'','base64url'));` +
      `console.log(t+' '+p.name+' '+(p.agents?p.agents.join(','):'')+' '+(p.clients?p.clients.join(','):''));` +
    `\\" \\"$URL\\" 2>/dev/null); ` +

    `TYPE=$(echo $PARSED|cut -d' ' -f1); ` +
    `NAME=$(echo $PARSED|cut -d' ' -f2); ` +

    // Read config
    `API_BASE=$($NODE -e \\"console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf-8')).apiBaseUrl)\\" \\"$CONFIG\\" 2>/dev/null); ` +
    `TOKEN=$($NODE -e \\"console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf-8')).token)\\" \\"$CREDS\\" 2>/dev/null); ` +

    `echo \\"[$(date -u +%Y-%m-%dT%H:%M:%SZ)] INFO  protocol handler: type=$TYPE name=$NAME\\" >>$LOG; ` +

    // Skills: curl to fetch + node to install locally
    `if [ \\"$TYPE\\" = \\"skill\\" ]; then ` +
      `TMP=$(mktemp /tmp/hctctl-XXXXXX.json); ` +
      `HC=$(curl -s -w '%{http_code}' -o $TMP ` +
        `-H \\"Authorization: Bearer $TOKEN\\" ` +
        `-H \\"Content-Type: application/json\\" ` +
        `\\"$API_BASE/api/skills/$NAME/content\\"); ` +
      `if [ \\"$HC\\" != \\"200\\" ]; then ` +
        `echo \\"[$(date -u +%Y-%m-%dT%H:%M:%SZ)] ERROR skill fetch failed HTTP=$HC\\" >>$LOG; ` +
        `rm -f $TMP; exit 1; ` +
      `fi; ` +
      // Node: write SKILL.md + extra files (purely local)
      `$NODE -e \\"` +
        `const fs=require('fs'),path=require('path'),os=require('os');` +
        `const log=m=>fs.appendFileSync(os.homedir()+'/.hctctl/handle.log','['+new Date().toISOString()+'] OK    '+m+'\\\\n');` +
        `const d=JSON.parse(fs.readFileSync(process.argv[1],'utf-8'));` +
        `const n=process.argv[2];` +
        `const dir=path.join(os.homedir(),'.claude','skills',n);` +
        `fs.mkdirSync(dir,{recursive:true});` +
        `fs.writeFileSync(path.join(dir,'SKILL.md'),d.content,'utf-8');` +
        `if(d.files_json){try{const f=typeof d.files_json==='string'?JSON.parse(d.files_json):d.files_json;` +
          `for(const[k,v]of Object.entries(f)){const p=path.join(dir,k);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,v,'utf-8');}}catch(e){}}` +
        `log('  -> '+dir);log('skill '+n+' installed');` +
      `\\" \\"$TMP\\" \\"$NAME\\" 2>>$LOG; ` +
      // Report install (best-effort via curl)
      `curl -s -o /dev/null -X POST ` +
        `-H \\"Authorization: Bearer $TOKEN\\" ` +
        `-H \\"Content-Type: application/json\\" ` +
        `-d '{\\\"source\\\":\\\"web\\\"}' ` +
        `\\"$API_BASE/api/skills/$NAME/install\\" 2>/dev/null; ` +
      `rm -f $TMP; ` +

    // MCP & Plugin: delegate to hctctl handle (uses curl env internally via the OS)
    `else ` +
      `$HCTCTL handle \\"$URL\\" >>$LOG 2>&1; ` +
    `fi` +
  `"
end open location
`;

  writeFileSync(scriptPath, appleScript, "utf-8");

  // Compile to .app
  const compileResult = spawn.sync("osacompile", ["-o", MAC_APP_DIR, scriptPath], {
    stdio: "pipe",
  });
  if (compileResult.status !== 0) {
    throw new Error(
      `osacompile 失败: ${compileResult.stderr?.toString() ?? ""}`
    );
  }

  // Patch Info.plist with URL scheme + bundle metadata
  const plistPath = join(MAC_APP_DIR, "Contents", "Info.plist");
  const plistBuddy = "/usr/libexec/PlistBuddy";
  const plistCmds = [
    // URL scheme
    `-c "Delete :CFBundleURLTypes" "${plistPath}"`,
    `-c "Add :CFBundleURLTypes array" "${plistPath}"`,
    `-c "Add :CFBundleURLTypes:0 dict" "${plistPath}"`,
    `-c "Add :CFBundleURLTypes:0:CFBundleURLName string 'hctctl Protocol'" "${plistPath}"`,
    `-c "Add :CFBundleURLTypes:0:CFBundleURLSchemes array" "${plistPath}"`,
    `-c "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string hctctl" "${plistPath}"`,
    // Bundle ID
    `-c "Delete :CFBundleIdentifier" "${plistPath}"`,
    `-c "Add :CFBundleIdentifier string com.hct.hctctl.launcher" "${plistPath}"`,
    // Hide from Dock
    `-c "Delete :LSUIElement" "${plistPath}"`,
    `-c "Add :LSUIElement bool true" "${plistPath}"`,
  ];

  for (const cmd of plistCmds) {
    try {
      execSync(`${plistBuddy} ${cmd}`, { stdio: "pipe" });
    } catch {
      // "Delete" may fail if key doesn't exist yet — that's fine
    }
  }

  // Re-sign (osacompile signature is invalidated by plist patch)
  try {
    execSync(`codesign --force --deep --sign - "${MAC_APP_DIR}"`, { stdio: "pipe" });
  } catch {
    // Non-fatal — unsigned applets still work on most setups
  }

  // Register with LaunchServices
  const lsregister =
    "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
  const result = spawn.sync(lsregister, ["-f", MAC_APP_DIR], { stdio: "pipe" });
  if (result.status !== 0) {
    throw new Error(
      `lsregister 失败 (exit=${result.status}): ${result.stderr?.toString() ?? ""}`
    );
  }
}

function unregisterMacOS(): void {
  const lsregister =
    "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
  if (existsSync(MAC_APP_DIR)) {
    try {
      spawn.sync(lsregister, ["-u", MAC_APP_DIR], { stdio: "pipe" });
    } catch {
      /* best-effort */
    }
    rmSync(MAC_APP_DIR, { recursive: true, force: true });
  }
}

// ── public command registrations ────────────────────────────────────

export function registerProtocolCommands(program: Command): void {
  program
    .command("install-protocol")
    .description("注册 hctctl:// 协议处理器 (浏览器一键部署需要)")
    .action(() => {
      const p = platform();
      try {
        if (p === "win32") {
          registerWindows();
          log.success("hctctl:// 协议已注册到 Windows 注册表 (HKCU)");
          log.dim("  浏览器中点击 hctctl:// 链接现在会唤起本机 hctctl");
        } else if (p === "darwin") {
          registerMacOS();
          log.success(`hctctl:// 协议已注册 (${MAC_APP_DIR})`);
          log.dim("  浏览器中点击 hctctl:// 链接现在会静默安装到本地");
        } else {
          log.warn(`暂不支持 ${p} 平台 (Linux 还没做 .desktop MimeType 注册)。`);
          log.dim("  Linux 用户改在网页详情页选 'CLI 命令' 复制 hctctl add xxx 命令到终端跑即可。");
          log.dim("  或:hctctl auth login 先登录,然后 hctctl add <skill-name> / hctctl mcp add <name> / hctctl plugin add <name>");
          process.exit(1);
        }
      } catch (e: any) {
        log.error(`注册失败: ${e.message}`);
        process.exit(1);
      }
    });

  program
    .command("uninstall-protocol")
    .description("移除 hctctl:// 协议处理器")
    .action(() => {
      const p = platform();
      if (p === "win32") {
        unregisterWindows();
        log.success("已从 Windows 注册表移除 hctctl:// 协议");
      } else if (p === "darwin") {
        unregisterMacOS();
        log.success("已移除 hctctl:// 协议 launcher");
      } else {
        log.warn(`暂不支持 ${p} 平台`);
      }
    });
}
