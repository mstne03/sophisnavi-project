import { limitsFromEnv } from "@/application/content/deployBudget";
import { triggerDeployHook } from "@/infrastructure/notion/webhook";
import { guardedDeploy, runtimeCacheLedger, type LedgerStore } from "./deployGuard";

type Env = Record<string, string | undefined>;

// El único camino por el que el webhook y el cron lanzan un build: Deploy Hook detrás del tope de builds (ADR-0007).
// Variables: VERCEL_DEPLOY_HOOK_URL, DEPLOY_MIN_INTERVAL_MINUTES (10), DEPLOY_MAX_PER_DAY (12).
export function publishDeploy(env: Env = process.env, log: (m: string) => void = console.log, store: LedgerStore = runtimeCacheLedger()) {
  return async (): Promise<boolean> => {
    const r = await guardedDeploy({ store, deploy: () => triggerDeployHook(env.VERCEL_DEPLOY_HOOK_URL), limits: limitsFromEnv(env), log });
    return r.deployed;
  };
}
