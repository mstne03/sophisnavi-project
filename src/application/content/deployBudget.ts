// Tope de builds lanzados desde Notion (ADR-0007). Pura: el registro lo guarda quien llama.
// Cada build se paga en Vercel Pro, y el Deploy Hook admite hasta 450 disparos por hora en equipos de pago: un bucle,
// un error o una ráfaga de eventos podría disparar el gasto. Dos frenos:
// - intervalo mínimo entre builds: lo que llegue antes lo recoge el cron en la siguiente pasada;
// - máximo de builds al día (UTC): a partir de ahí solo se publica a mano (redeploy en Vercel o push a main).

export type DeployLedger = { lastAt: string | null; day: string; count: number };
export type DeployLimits = { minIntervalMs: number; maxPerDay: number };
export type BudgetVerdict = { allowed: true } | { allowed: false; reason: "interval" | "daily-cap" };

export const DEFAULT_LIMITS: DeployLimits = { minIntervalMs: 10 * 60_000, maxPerDay: 12 };

const utcDay = (now: Date) => now.toISOString().slice(0, 10);

export function checkBudget(ledger: DeployLedger | null, now: Date, limits: DeployLimits): BudgetVerdict {
  if (!ledger) return { allowed: true };
  if (ledger.lastAt && now.getTime() - Date.parse(ledger.lastAt) < limits.minIntervalMs) return { allowed: false, reason: "interval" };
  const countToday = ledger.day === utcDay(now) ? ledger.count : 0;
  if (countToday >= limits.maxPerDay) return { allowed: false, reason: "daily-cap" };
  return { allowed: true };
}

export function recordDeploy(ledger: DeployLedger | null, now: Date): DeployLedger {
  const day = utcDay(now);
  const count = ledger && ledger.day === day ? ledger.count + 1 : 1;
  return { lastAt: now.toISOString(), day, count };
}

// Lee los límites de las variables de entorno; un valor ausente o inválido usa el de por defecto.
export function limitsFromEnv(env: Record<string, string | undefined>): DeployLimits {
  const minutes = positiveInt(env.DEPLOY_MIN_INTERVAL_MINUTES);
  const perDay = positiveInt(env.DEPLOY_MAX_PER_DAY);
  return {
    minIntervalMs: minutes === null ? DEFAULT_LIMITS.minIntervalMs : minutes * 60_000,
    maxPerDay: perDay ?? DEFAULT_LIMITS.maxPerDay,
  };
}

function positiveInt(v: string | undefined): number | null {
  if (v === undefined || !/^\d+$/.test(v.trim())) return null;
  const n = Number(v);
  return n > 0 ? n : null;
}

// Periodo de calma: las ediciones de una página publicada se publican cuando Sofi lleva `quietMs` sin tocar nada, para
// que una sesión de escritura acabe en un único build.
export function isQuiet(updatedAts: string[], now: Date, quietMs: number): boolean {
  return updatedAts.every((t) => now.getTime() - Date.parse(t) >= quietMs);
}

export const DEFAULT_QUIET_MINUTES = 5;

// PUBLISH_QUIET_MINUTES: minutos sin ediciones antes de que el cron publique (por defecto, 5).
export function quietMsFromEnv(env: Record<string, string | undefined>): number {
  return (positiveInt(env.PUBLISH_QUIET_MINUTES) ?? DEFAULT_QUIET_MINUTES) * 60_000;
}
