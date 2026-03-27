import { config } from "./config";
import { runShellCommand } from "./process";

export type ClaudeAccountInfo = {
  loggedIn: boolean;
  authMethod: string;
  apiProvider: string;
  email?: string;
  subscriptionType: string;
  checkedAt: string;
};

type AuthStatusEnvelope = {
  loggedIn?: boolean;
  authMethod?: string;
  apiProvider?: string;
  email?: string;
  subscriptionType?: string;
};

let cachedAccountInfo: ClaudeAccountInfo | null = null;

function nowIso(): string {
  return new Date().toISOString();
}

export async function getClaudeAccountInfo(forceRefresh = false): Promise<ClaudeAccountInfo> {
  if (cachedAccountInfo && !forceRefresh) {
    return cachedAccountInfo;
  }

  try {
    const { stdout, stderr } = await runShellCommand([config.claudeBin, "auth", "status"], config.defaultClaudeWorkdir);
    const payload = JSON.parse(stdout) as AuthStatusEnvelope;
    cachedAccountInfo = {
      loggedIn: Boolean(payload.loggedIn),
      authMethod: payload.authMethod ?? "unknown",
      apiProvider: payload.apiProvider ?? "unknown",
      email: payload.email,
      subscriptionType: (payload.subscriptionType ?? "unknown").toLowerCase(),
      checkedAt: nowIso()
    };

    if (stderr.trim()) {
      console.warn(stderr.trim());
    }

    return cachedAccountInfo;
  } catch {
    cachedAccountInfo = {
      loggedIn: false,
      authMethod: "unknown",
      apiProvider: "unknown",
      subscriptionType: "unknown",
      checkedAt: nowIso()
    };
    return cachedAccountInfo;
  }
}
