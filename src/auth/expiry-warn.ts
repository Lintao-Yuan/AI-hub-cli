import { Buffer } from "node:buffer";

import { getRefreshToken } from "./credential-store.js";
import { log } from "../utils/logger.js";

/** Decode the `exp` claim from a JWT (Unix seconds). Returns null if not parseable. */
function decodeJwtExp(token: string): number | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const json = JSON.parse(Buffer.from(padded, "base64").toString("utf-8"));
    return typeof json.exp === "number" ? json.exp : null;
  } catch {
    return null;
  }
}

const WARN_THRESHOLD_DAYS = 7;

/**
 * 如果 refresh_token 即将过期(<7 天)或已过期,在终端打印提示。
 *
 * 调用时机:任何需要登录的命令在 ensureAuthed 通过之后调一次。
 * 设计目标:让用户在静默续期真正失败前就主动跑 auth login。
 */
export function warnIfRefreshExpiring(): void {
  const rt = getRefreshToken();
  if (!rt) return;
  const exp = decodeJwtExp(rt);
  if (exp === null) return;
  const nowSec = Date.now() / 1000;
  const daysLeft = Math.floor((exp - nowSec) / 86400);
  if (daysLeft < 0) {
    log.warn("登录已过期 — 下次上报可能失败,请立刻运行: hctctl auth login");
  } else if (daysLeft < WARN_THRESHOLD_DAYS) {
    log.warn(`登录将在 ${daysLeft} 天后过期 — 建议运行: hctctl auth login 续期`);
  }
}
