import { describe, expect, it } from "vitest";
import { checkBudget, DEFAULT_LIMITS, isQuiet, limitsFromEnv, quietMsFromEnv, recordDeploy } from "./deployBudget";

const at = (iso: string) => new Date(iso);
const limits = { minIntervalMs: 10 * 60_000, maxPerDay: 3 };

// Protege el gasto: ningún evento, bucle o ráfaga puede lanzar más builds de los que caben en el intervalo y el tope diario.
describe("checkBudget", () => {
  it("sin registro, deja pasar", () => {
    expect(checkBudget(null, at("2026-12-21T10:00:00Z"), limits)).toEqual({ allowed: true });
  });

  it("retiene un build antes del intervalo mínimo y lo deja pasar después", () => {
    const ledger = { lastAt: "2026-12-21T10:00:00.000Z", day: "2026-12-21", count: 1 };
    expect(checkBudget(ledger, at("2026-12-21T10:09:59Z"), limits)).toEqual({ allowed: false, reason: "interval" });
    expect(checkBudget(ledger, at("2026-12-21T10:10:00Z"), limits)).toEqual({ allowed: true });
  });

  it("retiene al llegar al tope diario y vuelve a contar desde cero al cambiar de día (UTC)", () => {
    const ledger = { lastAt: "2026-12-21T10:00:00.000Z", day: "2026-12-21", count: 3 };
    expect(checkBudget(ledger, at("2026-12-21T20:00:00Z"), limits)).toEqual({ allowed: false, reason: "daily-cap" });
    expect(checkBudget(ledger, at("2026-12-22T00:00:00Z"), limits)).toEqual({ allowed: true });
  });
});

describe("recordDeploy", () => {
  it("suma en el mismo día y reinicia al cambiar de día", () => {
    const first = recordDeploy(null, at("2026-12-21T10:00:00Z"));
    expect(first).toEqual({ lastAt: "2026-12-21T10:00:00.000Z", day: "2026-12-21", count: 1 });
    expect(recordDeploy(first, at("2026-12-21T11:00:00Z")).count).toBe(2);
    expect(recordDeploy(first, at("2026-12-22T00:01:00Z"))).toEqual({ lastAt: "2026-12-22T00:01:00.000Z", day: "2026-12-22", count: 1 });
  });
});

describe("límites desde el entorno", () => {
  it("usa los valores válidos y cae a los de por defecto con ausentes, cero o basura", () => {
    expect(limitsFromEnv({ DEPLOY_MIN_INTERVAL_MINUTES: "15", DEPLOY_MAX_PER_DAY: "20" })).toEqual({ minIntervalMs: 15 * 60_000, maxPerDay: 20 });
    expect(limitsFromEnv({})).toEqual(DEFAULT_LIMITS);
    expect(limitsFromEnv({ DEPLOY_MIN_INTERVAL_MINUTES: "0", DEPLOY_MAX_PER_DAY: "-1" })).toEqual(DEFAULT_LIMITS);
    expect(limitsFromEnv({ DEPLOY_MIN_INTERVAL_MINUTES: "diez", DEPLOY_MAX_PER_DAY: "1e9" })).toEqual(DEFAULT_LIMITS);
    expect(quietMsFromEnv({})).toBe(5 * 60_000);
    expect(quietMsFromEnv({ PUBLISH_QUIET_MINUTES: "2" })).toBe(2 * 60_000);
  });
});

describe("isQuiet", () => {
  it("solo hay calma si todas las ediciones tienen al menos ese tiempo", () => {
    const now = at("2026-12-21T10:10:00Z");
    expect(isQuiet(["2026-12-21T10:00:00.000Z", "2026-12-21T10:05:00.000Z"], now, 5 * 60_000)).toBe(true);
    expect(isQuiet(["2026-12-21T10:00:00.000Z", "2026-12-21T10:06:00.000Z"], now, 5 * 60_000)).toBe(false);
  });
});
