import { getCache } from "@vercel/functions";
import { checkBudget, recordDeploy, type DeployLedger, type DeployLimits } from "@/application/content/deployBudget";

// Dónde se guarda el registro de builds. En Vercel, la Runtime Cache del proyecto (regional; las funciones van en fra1).
export type LedgerStore = { read(): Promise<DeployLedger | null>; write(ledger: DeployLedger): Promise<void> };

const KEY = "deploy-ledger";
const TTL_S = 2 * 24 * 3600;

export function runtimeCacheLedger(cache = getCache({ namespace: "sophisnavi" })): LedgerStore {
  return {
    async read() {
      const v = await cache.get(KEY);
      return isLedger(v) ? v : null;
    },
    async write(ledger) {
      await cache.set(KEY, ledger, { ttl: TTL_S, name: "Registro de builds lanzados desde Notion" });
    },
  };
}

export type GuardDeps = {
  store: LedgerStore;
  deploy: () => Promise<boolean>; // triggerDeployHook
  limits: DeployLimits;
  now?: () => Date;
  log?: (msg: string) => void;
};

export type GuardResult = { deployed: boolean; reason?: "interval" | "daily-cap" | "rate-limited" };

// Lanza el build solo si cabe en el tope (deployBudget). El build se anota ANTES de llamar al hook: si el hook falla, el
// hueco queda gastado, que es el lado seguro. Si la caché no responde, se publica igualmente (lo registra el log): el
// límite del propio Deploy Hook y los avisos de gasto del equipo siguen ahí.
export async function guardedDeploy(deps: GuardDeps): Promise<GuardResult> {
  const log = deps.log ?? (() => {});
  const now = (deps.now ?? (() => new Date()))();
  const ledger = await deps.store.read().catch((e: Error) => {
    log(`deploy-guard: no se pudo leer el registro (${e.message}); se publica sin tope`);
    return null;
  });
  const verdict = checkBudget(ledger, now, deps.limits);
  if (!verdict.allowed) {
    log(`deploy-guard: build retenido (${verdict.reason}); último ${ledger?.lastAt}, ${ledger?.count} hoy`);
    return { deployed: false, reason: verdict.reason };
  }
  await deps.store.write(recordDeploy(ledger, now)).catch((e: Error) => log(`deploy-guard: no se pudo guardar el registro (${e.message})`));
  if (!(await deps.deploy())) return { deployed: false, reason: "rate-limited" };
  return { deployed: true };
}

const isLedger = (v: unknown): v is DeployLedger => {
  if (typeof v !== "object" || v === null) return false;
  const l = v as Partial<DeployLedger>;
  return (l.lastAt === null || typeof l.lastAt === "string") && typeof l.day === "string" && typeof l.count === "number";
};
