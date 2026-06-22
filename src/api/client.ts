import { getRefreshToken, getToken, saveToken } from "../auth/credential-store.js";
import { getConfig } from "../utils/config.js";
import { log } from "../utils/logger.js";

/**
 * 用本地 refresh_token 换新 access_token,成功则写回 credentials.json 并返回新 access。
 * 失败(无 refresh / 401 / 网络)返回 null,由调用方决定是否提示用户。
 */
async function tryRefresh(): Promise<string | null> {
  const rt = getRefreshToken();
  if (!rt) return null;
  const { apiBaseUrl } = getConfig();
  try {
    const resp = await fetch(`${apiBaseUrl}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: rt }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { access_token: string };
    saveToken(data.access_token);   // 保留磁盘里已有 refreshToken
    return data.access_token;
  } catch {
    return null;
  }
}

async function rawFetch(url: string, options: RequestInit, token: string | null): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> || {}),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return fetch(url, { ...options, headers });
}

async function request(path: string, options: RequestInit = {}): Promise<Response> {
  const config = getConfig();
  let token = getToken();

  if (!token && !path.includes("/auth/")) {
    log.error("未登录，请先运行: hctctl auth login");
    process.exit(1);
  }

  const url = `${config.apiBaseUrl}${path}`;
  let resp = await rawFetch(url, options, token);

  // 401 且非 refresh 端点 → 尝试 refresh 后重试一次
  if (resp.status === 401 && !path.startsWith("/api/auth/refresh")) {
    const newAccess = await tryRefresh();
    if (newAccess) {
      log.dim("[auth] access_token 已自动续期");
      resp = await rawFetch(url, options, newAccess);
    }
  }

  if (resp.status === 401) {
    log.error("登录已过期，请重新运行: hctctl auth login");
    process.exit(1);
  }

  return resp;
}

/** 外部模块也能复用的静默续期函数(handle.ts 里的 7 个上报函数会用到) */
export async function refreshAccessTokenSilently(): Promise<string | null> {
  return tryRefresh();
}

export const api = {
  get: (path: string) => request(path),
  post: (path: string, body?: unknown) =>
    request(path, { method: "POST", body: body ? JSON.stringify(body) : undefined }),
  put: (path: string, body?: unknown) =>
    request(path, { method: "PUT", body: body ? JSON.stringify(body) : undefined }),
  delete: (path: string) => request(path, { method: "DELETE" }),
};
