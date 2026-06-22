import { getToken } from "./credential-store.js";
import { getConfig } from "../utils/config.js";

interface ReportReadyArgs {
  source?: string;
  hctctlVersion?: string;
}

export async function reportHctctlReady({
  source = "auth_login",
  hctctlVersion,
}: ReportReadyArgs = {}): Promise<void> {
  const token = getToken();
  if (!token) return;

  const { apiBaseUrl } = getConfig();
  try {
    await fetch(`${apiBaseUrl}/api/auth/hctctl-ready`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        status: "ready",
        source,
        hctctl_version: hctctlVersion,
      }),
    });
  } catch {
    // best-effort: readiness 上报失败不影响登录成功
  }
}
