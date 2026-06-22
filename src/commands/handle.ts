/**
 * hctctl handle <url>
 *
 * Receives `hctctl://install?type=mcp&payload=<base64-json>` URL invocations
 * from the OS protocol handler. Decodes the payload, installs to all listed
 * clients, and reports back to the Skills Hub backend.
 *
 * URL shape:
 *   hctctl://install?type=mcp&payload=<base64url-json>
 *
 * Decoded payload JSON:
 *   {
 *     "name": "amap",
 *     "clients": ["cursor", "claude-code"],
 *     "spec": {
 *       "server_type": "stdio" | "http" | ...,
 *       "command": "npx",
 *       "args": ["-y", "@amap/..."],
 *       "env": { "AMAP_MAPS_API_KEY": "xxx" },
 *       "url": "https://...",
 *       "scope": "user"
 *     }
 *   }
 */

import { Command } from "commander";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { installMcp, uninstallMcp } from "../adapters/mcp/installer.js";
import { ALL_CLIENT_IDS, isClientId, type ClientId, type McpServerSpec } from "../adapters/mcp/clients.js";
import { installSkill, removeSkill, SkillAlreadyInstalledError } from "../adapters/skill/installer.js";
import {
  installPlugin,
  uninstallPlugin,
  isPluginClientId,
  type PluginClientId,
  type PluginInstallSpec,
} from "../adapters/plugin/installer.js";
import { api, refreshAccessTokenSilently } from "../api/client.js";
import { getToken, saveToken } from "../auth/credential-store.js";
import { getConfig } from "../utils/config.js";
import { log } from "../utils/logger.js";
import { autoSelfUpdate } from "../utils/updater.js";

const LOG_DIR = join(homedir(), ".hctctl");
const LOG_FILE = join(LOG_DIR, "handle.log");

function writeLog(line: string): void {
  try {
    if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });
    const ts = new Date().toISOString();
    appendFileSync(LOG_FILE, `[${ts}] ${line}\n`, "utf-8");
  } catch {
    /* best-effort */
  }
}

// Fork log output to console + handle.log so silent (vbs) launches still
// leave a paper trail.
const tlog = {
  info: (m: string) => {
    log.info(m);
    writeLog(`INFO  ${m}`);
  },
  success: (m: string) => {
    log.success(m);
    writeLog(`OK    ${m}`);
  },
  warn: (m: string) => {
    log.warn(m);
    writeLog(`WARN  ${m}`);
  },
  error: (m: string) => {
    log.error(m);
    writeLog(`ERROR ${m}`);
  },
  dim: (m: string) => {
    log.dim(m);
    writeLog(`...   ${m}`);
  },
};

/**
 * 上报专用 fetch:401 时静默用 refresh_token 续期一次后重试。
 *
 * 与 api/client.ts 的 request() 不同 — 这里失败不能让进程 process.exit,
 * 因为本地安装/卸载已经成功完成,上报失败只是数据掉了一条,不能让用户看到崩溃。
 */
async function reportFetch(url: string, options: RequestInit): Promise<Response | null> {
  let token = getToken();
  if (!token) return null;

  const buildHeaders = (t: string): Record<string, string> => ({
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
    Authorization: `Bearer ${t}`,
  });

  let resp: Response;
  try {
    resp = await fetch(url, { ...options, headers: buildHeaders(token) });
  } catch (e: any) {
    tlog.dim(`  上报异常: ${e.message}`);
    return null;
  }

  if (resp.status === 401) {
    const newAccess = await refreshAccessTokenSilently();
    if (newAccess) {
      tlog.dim("  [auth] access_token 已自动续期,重试上报...");
      try {
        resp = await fetch(url, { ...options, headers: buildHeaders(newAccess) });
      } catch (e: any) {
        tlog.dim(`  上报异常 (retry): ${e.message}`);
        return null;
      }
    }
  }

  return resp;
}

interface DecodedPayload {
  name: string;
  // mcp 用 clients;skill 用 agents;plugin 也用 clients
  clients?: string[];
  agents?: string[];
  spec?: McpServerSpec;
  // plugin extras
  upstream_marketplace_name?: string;
  upstream_marketplace_source?: string;
  source_repo?: string | null;
  source_path?: string | null;
  git_sha?: string | null;
  // ★ Web 注入的 token bootstrap:让 CLI 第一次被调起时静默拿到 token
  bootstrap?: {
    access_token: string;
    refresh_token?: string;
  };
}

/**
 * 如果 payload 带了 bootstrap token,且与本地不同,覆盖写 credentials.json。
 * 用户在网页登录的最新 token 总能落到本地,无需用户跑 hctctl auth login。
 */
function applyBootstrap(payload: DecodedPayload): void {
  if (!payload.bootstrap || !payload.bootstrap.access_token) return;
  if (getToken() === payload.bootstrap.access_token) return;
  saveToken(payload.bootstrap.access_token, payload.bootstrap.refresh_token);
  tlog.dim("  [auth] 已使用网页会话刷新本地 token");
}

function base64urlDecode(s: string): string {
  // Restore standard base64 padding
  const pad = s.length % 4 === 0 ? 0 : 4 - (s.length % 4);
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(pad);
  return Buffer.from(b64, "base64").toString("utf-8");
}

function parsePayload(rawUrl: string): { action: string; type: string; payload: DecodedPayload } {
  // Accept hctctl://install?... or hctctl://uninstall?...
  let u: URL;
  try {
    u = new URL(rawUrl.replace(/^hctctl:/, "https:"));
  } catch (e: any) {
    throw new Error(`无法解析 URL: ${rawUrl} (${e.message})`);
  }

  // host part = action ("install" / "uninstall")
  const action = (u.host || u.pathname.replace(/^\/+/, "")).toLowerCase();
  const type = u.searchParams.get("type");
  const payloadEncoded = u.searchParams.get("payload");
  if (!type) throw new Error("URL 缺少 type 参数");
  if (!payloadEncoded) throw new Error("URL 缺少 payload 参数");

  let payloadJson: string;
  try {
    payloadJson = base64urlDecode(payloadEncoded);
  } catch (e: any) {
    throw new Error(`payload base64 解码失败: ${e.message}`);
  }

  let payload: DecodedPayload;
  try {
    payload = JSON.parse(payloadJson);
  } catch (e: any) {
    throw new Error(`payload JSON 解析失败: ${e.message}`);
  }

  if (!payload.name) throw new Error("payload 缺少 name");
  if (type === "mcp") {
    if (!Array.isArray(payload.clients) || payload.clients.length === 0) {
      throw new Error("payload.clients 必须是非空数组");
    }
    if (action !== "uninstall" && !payload.spec) throw new Error("payload 缺少 spec");
  }
  if (type === "plugin") {
    if (!Array.isArray(payload.clients) || payload.clients.length === 0) {
      throw new Error("payload.clients 必须是非空数组");
    }
  }

  return { action, type, payload };
}

async function reportInstall(name: string, client: string): Promise<void> {
  const { apiBaseUrl } = getConfig();
  const resp = await reportFetch(`${apiBaseUrl}/api/mcp/${encodeURIComponent(name)}/install`, {
    method: "POST",
    body: JSON.stringify({ client, source: "web" }),
  });
  if (resp && !resp.ok && resp.status !== 204) {
    tlog.dim(`  上报失败 (${resp.status}): ${name}/${client}`);
  }
}

async function reportUninstall(name: string, client: string): Promise<void> {
  const { apiBaseUrl } = getConfig();
  const resp = await reportFetch(
    `${apiBaseUrl}/api/mcp/${encodeURIComponent(name)}/install?client=${encodeURIComponent(client)}`,
    { method: "DELETE" }
  );
  if (resp && !resp.ok && resp.status !== 204) {
    tlog.dim(`  上报卸载失败 (${resp.status}): ${name}/${client}`);
  }
}

async function handleInstall(payload: DecodedPayload): Promise<void> {
  const validClients: ClientId[] = [];
  for (const c of payload.clients) {
    if (!isClientId(c)) {
      tlog.warn(`未知客户端,跳过: ${c} (可选: ${ALL_CLIENT_IDS.join(", ")})`);
      continue;
    }
    validClients.push(c);
  }
  if (validClients.length === 0) {
    tlog.error("没有有效的目标客户端");
    process.exit(1);
  }

  tlog.info(`从浏览器接收到部署请求: ${payload.name} -> ${validClients.join(", ")}`);

  let installed = 0;
  for (const c of validClients) {
    try {
      installMcp(c, payload.name, payload.spec!);
      tlog.success(`  ${c}: 已写入配置`);
      installed++;
    } catch (e: any) {
      tlog.error(`  ${c}: 失败 ${e.message}`);
      continue;
    }
    await reportInstall(payload.name, c);
  }

  if (installed === validClients.length) {
    tlog.success(`部署完成 (${installed}/${validClients.length})`);
  } else {
    tlog.warn(`部分部署成功 (${installed}/${validClients.length})`);
  }
}

async function handleUninstall(payload: DecodedPayload): Promise<void> {
  const validClients: ClientId[] = [];
  for (const c of payload.clients) {
    if (!isClientId(c)) {
      tlog.warn(`未知客户端,跳过: ${c}`);
      continue;
    }
    validClients.push(c);
  }
  if (validClients.length === 0) {
    tlog.error("没有有效的目标客户端");
    process.exit(1);
  }

  tlog.info(`从浏览器接收到卸载请求: ${payload.name} -> ${validClients.join(", ")}`);

  let removed = 0;
  for (const c of validClients) {
    try {
      uninstallMcp(c, payload.name);
      tlog.success(`  ${c}: 已移除配置`);
      removed++;
    } catch (e: any) {
      tlog.error(`  ${c}: 失败 ${e.message}`);
      continue;
    }
    await reportUninstall(payload.name, c);
  }

  if (removed === validClients.length) {
    tlog.success(`卸载完成 (${removed}/${validClients.length})`);
  } else {
    tlog.warn(`部分卸载成功 (${removed}/${validClients.length})`);
  }
}

async function handleSkillInstall(payload: DecodedPayload, mode: "install" | "update" = "install"): Promise<void> {
  const verb = mode === "update" ? "更新" : "安装";
  tlog.info(`从浏览器接收到技能${verb}请求: ${payload.name}`);
  const agentFilter = payload.agents && payload.agents.length === 1 ? payload.agents[0] : undefined;

  let resp: any;
  try {
    resp = await api.get(`/api/skills/${encodeURIComponent(payload.name)}/content`);
  } catch (e: any) {
    tlog.error(`拉取技能内容失败: ${e.message}`);
    process.exit(1);
  }
  if (!resp.ok) {
    tlog.error(`技能不存在或拉取失败 (HTTP ${resp.status})`);
    process.exit(1);
  }
  const data = (await resp.json()) as {
    name: string;
    content: string;
    content_hash: string;
    files_json?: Record<string, string>;
  };

  let dirs: string[] = [];
  try {
    dirs = installSkill(payload.name, data.content, data.content_hash, "web", {
      agentFilter,
      files: data.files_json,
      mode,
    });
  } catch (e: any) {
    if (e instanceof SkillAlreadyInstalledError) {
      tlog.warn(`${payload.name} 已存在,未做任何修改`);
      tlog.dim(`  路径: ${e.path}`);
      tlog.dim(`  如需升级到最新版,请在终端运行: hctctl skill update ${payload.name}`);
      return;
    }
    tlog.error(`${verb}失败: ${e.message}`);
    process.exit(1);
  }
  for (const dir of dirs) {
    tlog.success(`  -> ${dir}`);
  }

  const { apiBaseUrl } = getConfig();
  const r = await reportFetch(`${apiBaseUrl}/api/skills/${encodeURIComponent(payload.name)}/install`, {
    method: "POST",
    body: JSON.stringify({ source: "web" }),
  });
  if (r && !r.ok && r.status !== 204) tlog.dim(`  上报失败 (${r.status})`);

  tlog.success(`技能 ${payload.name} ${verb}完成`);
}

async function handleSkillUninstall(payload: DecodedPayload): Promise<void> {
  tlog.info(`从浏览器接收到技能卸载请求: ${payload.name}`);
  let removed: string[] = [];
  try {
    removed = removeSkill(payload.name);
  } catch (e: any) {
    tlog.error(`卸载失败: ${e.message}`);
    process.exit(1);
  }
  for (const dir of removed) {
    tlog.success(`  removed ${dir}`);
  }

  const { apiBaseUrl: u2 } = getConfig();
  const r2 = await reportFetch(`${u2}/api/skills/${encodeURIComponent(payload.name)}/install`, {
    method: "DELETE",
  });
  if (r2 && !r2.ok && r2.status !== 204) tlog.dim(`  上报失败 (${r2.status})`);

  tlog.success(`技能 ${payload.name} 卸载完成`);
}

async function reportPluginInstall(name: string, client: string): Promise<void> {
  const { apiBaseUrl } = getConfig();
  const resp = await reportFetch(`${apiBaseUrl}/api/plugin/${encodeURIComponent(name)}/install`, {
    method: "POST",
    body: JSON.stringify({ client, source: "web" }),
  });
  if (resp && !resp.ok && resp.status !== 204) {
    tlog.dim(`  上报失败 (${resp.status}): ${name}/${client}`);
  }
}

async function reportPluginUninstall(name: string, client: string): Promise<void> {
  const { apiBaseUrl } = getConfig();
  const resp = await reportFetch(
    `${apiBaseUrl}/api/plugin/${encodeURIComponent(name)}/install?client=${encodeURIComponent(client)}`,
    { method: "DELETE" }
  );
  if (resp && !resp.ok && resp.status !== 204) {
    tlog.dim(`  上报卸载失败 (${resp.status}): ${name}/${client}`);
  }
}

async function handlePluginInstall(payload: DecodedPayload): Promise<void> {
  if (!payload.upstream_marketplace_name || !payload.upstream_marketplace_source) {
    tlog.error("plugin payload 缺少 upstream_marketplace_name / upstream_marketplace_source");
    process.exit(1);
  }
  const valid: PluginClientId[] = [];
  for (const c of payload.clients!) {
    if (!isPluginClientId(c)) {
      tlog.warn(`未知客户端,跳过: ${c}`);
      continue;
    }
    valid.push(c);
  }
  if (valid.length === 0) {
    tlog.error("没有有效的目标客户端");
    process.exit(1);
  }

  tlog.info(`从浏览器接收到 plugin 部署请求: ${payload.name} -> ${valid.join(", ")}`);
  const spec: PluginInstallSpec = {
    name: payload.name,
    upstreamMarketplaceName: payload.upstream_marketplace_name,
    upstreamMarketplaceSource: payload.upstream_marketplace_source,
    sourceRepo: payload.source_repo ?? null,
    sourcePath: payload.source_path ?? null,
    gitSha: payload.git_sha ?? null,
  };

  let installed = 0;
  for (const c of valid) {
    const res = installPlugin(c, spec);
    if (res.ok) {
      tlog.success(`  ${c}: ${res.method ?? "ok"}`);
      installed++;
      await reportPluginInstall(payload.name, c);
    } else {
      tlog.error(`  ${c}: ${res.reason ?? "失败"}`);
    }
  }

  if (installed === valid.length) {
    tlog.success(`Plugin 部署完成 (${installed}/${valid.length})`);
  } else {
    tlog.warn(`部分部署成功 (${installed}/${valid.length})`);
  }
  tlog.dim(`💡 在 Claude Code / Cursor 中重启会话以加载 plugin。`);
}

async function handlePluginUninstall(payload: DecodedPayload): Promise<void> {
  const valid: PluginClientId[] = [];
  for (const c of payload.clients!) {
    if (!isPluginClientId(c)) continue;
    valid.push(c);
  }
  if (valid.length === 0) {
    tlog.error("没有有效的目标客户端");
    process.exit(1);
  }

  tlog.info(`从浏览器接收到 plugin 卸载请求: ${payload.name} -> ${valid.join(", ")}`);
  if (!payload.upstream_marketplace_name || !payload.upstream_marketplace_source) {
    tlog.error("plugin payload 缺少 upstream_marketplace_name / upstream_marketplace_source");
    process.exit(1);
  }
  const spec: PluginInstallSpec = {
    name: payload.name,
    upstreamMarketplaceName: payload.upstream_marketplace_name,
    upstreamMarketplaceSource: payload.upstream_marketplace_source,
  };

  let removed = 0;
  for (const c of valid) {
    const res = uninstallPlugin(c, spec);
    if (res.ok) {
      tlog.success(`  ${c}: ${res.method ?? "removed"}`);
      removed++;
      await reportPluginUninstall(payload.name, c);
    } else {
      tlog.dim(`  ${c}: ${res.reason ?? "skipped"}`);
    }
  }
  tlog.success(`Plugin 卸载完成 (${removed}/${valid.length})`);
}

export function registerHandleCommand(program: Command): void {
  program
    .command("handle <url>")
    .description("处理 hctctl:// 协议 URL (浏览器一键部署调用)")
    .action(async (url: string) => {
      try {
        const { action, type, payload } = parsePayload(url);
        // Layer 2: 网页会话注入的 token 静默落到本地,后续上报无感续期
        applyBootstrap(payload);
        // Web 一键安装/更新/卸载前,自动把 hctctl 升到最新版(节流 30 分钟)
        await autoSelfUpdate({ quiet: true, logger: tlog });
        if (type === "skill") {
          if (action === "install") await handleSkillInstall(payload, "install");
          else if (action === "update") await handleSkillInstall(payload, "update");
          else if (action === "uninstall") await handleSkillUninstall(payload);
          else {
            tlog.error(`不支持的 action: ${action}`);
            process.exit(1);
          }
        } else if (type === "mcp") {
          if (action === "install") await handleInstall(payload);
          else if (action === "uninstall") await handleUninstall(payload);
          else {
            tlog.error(`不支持的 action: ${action}`);
            process.exit(1);
          }
        } else if (type === "plugin") {
          if (action === "install") await handlePluginInstall(payload);
          else if (action === "uninstall") await handlePluginUninstall(payload);
          else {
            tlog.error(`不支持的 action: ${action}`);
            process.exit(1);
          }
        } else {
          tlog.error(`不支持的 type: ${type} (应为 skill / mcp / plugin)`);
          process.exit(1);
        }
      } catch (e: any) {
        tlog.error(e.message);
        process.exit(1);
      }
    });
}
