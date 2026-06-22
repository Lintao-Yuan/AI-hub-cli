import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const CONFIG_DIR = join(homedir(), ".hctctl");
const LEGACY_CONFIG_DIR = join(homedir(), ".skillshct");
const CONFIG_FILE = join(CONFIG_DIR, "config.json");
const UPDATE_STATE_FILE = join(CONFIG_DIR, "update-state.json");

export const GITHUB_REPO = "your-org/your-skills-repo";
export const REGISTRY_URL = process.env.HCTCTL_REGISTRY_URL || "https://registry.npmjs.org";

interface Config {
  apiBaseUrl: string;
  githubRepo: string;
  registryUrl: string;
}

const DEFAULT_CONFIG: Config = {
  apiBaseUrl: process.env.HCTCTL_API_BASE_URL || "http://localhost:10030",
  githubRepo: GITHUB_REPO,
  registryUrl: REGISTRY_URL,
};

let migratedThisProcess = false;

function migrateLegacyDirOnce(): void {
  if (migratedThisProcess) return;
  migratedThisProcess = true;
  if (!existsSync(LEGACY_CONFIG_DIR)) return;
  if (existsSync(CONFIG_DIR)) return;
  try {
    mkdirSync(CONFIG_DIR, { recursive: true });
    const entries = readdirSync(LEGACY_CONFIG_DIR, { withFileTypes: true });
    for (const e of entries) {
      if (!e.isFile()) continue;
      copyFileSync(join(LEGACY_CONFIG_DIR, e.name), join(CONFIG_DIR, e.name));
    }
  } catch {
    /* ignore — migration is best-effort */
  }
}

export function ensureConfigDir(): void {
  migrateLegacyDirOnce();
  if (!existsSync(CONFIG_DIR)) {
    mkdirSync(CONFIG_DIR, { recursive: true });
  }
}

export function getConfig(): Config {
  ensureConfigDir();
  if (!existsSync(CONFIG_FILE)) {
    writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_CONFIG, null, 2));
    return DEFAULT_CONFIG;
  }
  try {
    return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(CONFIG_FILE, "utf-8")) };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function getConfigDir(): string {
  return CONFIG_DIR;
}

interface UpdateState {
  lastCheck: number;
  latestVersion: string | null;
  /** 上次成功跑 npm i -g 升级 hctctl 的时间戳,用于做节流避免每次操作都跑 npm */
  lastSelfUpdate?: number;
}

export function getUpdateState(): UpdateState {
  ensureConfigDir();
  if (!existsSync(UPDATE_STATE_FILE)) return { lastCheck: 0, latestVersion: null };
  try {
    return JSON.parse(readFileSync(UPDATE_STATE_FILE, "utf-8"));
  } catch {
    return { lastCheck: 0, latestVersion: null };
  }
}

export function setUpdateState(state: UpdateState): void {
  ensureConfigDir();
  writeFileSync(UPDATE_STATE_FILE, JSON.stringify(state, null, 2));
}
