import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { ensureConfigDir, getConfigDir } from "../utils/config.js";

const CREDENTIALS_FILE = join(getConfigDir(), "credentials.json");

/**
 * credentials.json 结构(v2):
 *   { token: <access>, refreshToken: <refresh>, savedAt: ISO }
 *
 * 向后兼容 v1(只有 token 字段)——读 v1 时 refreshToken 为空,
 * 401 时无法静默续期,行为退化为旧版的"提示用户重新 login"。
 */
interface Credentials {
  token: string;
  refreshToken?: string;
  savedAt: string;
}

export function saveToken(token: string, refreshToken?: string): void {
  ensureConfigDir();
  // 如果只传 access,保留磁盘里已有的 refreshToken(避免新 access 把老 refresh 覆盖丢失)
  let existingRefresh: string | undefined;
  if (!refreshToken && existsSync(CREDENTIALS_FILE)) {
    try {
      const old: Credentials = JSON.parse(readFileSync(CREDENTIALS_FILE, "utf-8"));
      existingRefresh = old.refreshToken;
    } catch {
      // ignore
    }
  }
  const creds: Credentials = {
    token,
    refreshToken: refreshToken ?? existingRefresh,
    savedAt: new Date().toISOString(),
  };
  writeFileSync(CREDENTIALS_FILE, JSON.stringify(creds, null, 2));
}

export function getToken(): string | null {
  if (!existsSync(CREDENTIALS_FILE)) return null;
  try {
    const creds: Credentials = JSON.parse(readFileSync(CREDENTIALS_FILE, "utf-8"));
    return creds.token || null;
  } catch {
    return null;
  }
}

export function getRefreshToken(): string | null {
  if (!existsSync(CREDENTIALS_FILE)) return null;
  try {
    const creds: Credentials = JSON.parse(readFileSync(CREDENTIALS_FILE, "utf-8"));
    return creds.refreshToken || null;
  } catch {
    return null;
  }
}

export function clearToken(): void {
  if (existsSync(CREDENTIALS_FILE)) {
    unlinkSync(CREDENTIALS_FILE);
  }
}
