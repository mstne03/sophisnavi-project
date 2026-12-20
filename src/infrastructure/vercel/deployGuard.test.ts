import { describe, expect, it, vi } from "vitest";
import type { DeployLedger } from "@/application/content/deployBudget";
import { guardedDeploy, runtimeCacheLedger, type LedgerStore } from "./deployGuard";

function memoryStore(initial: DeployLedger | null = null): LedgerStore & { value: DeployLedger | null } {
  const s = {
    value: initial,
    read: async () => s.value,
    write: async (l: DeployLedger) => {
      s.value = l;
    },
  };
  return s;
}

const limits = { minIntervalMs: 10 * 60_000, maxPerDay: 2 };
const clock = (iso: string) => () => new Date(iso);

// Protege el gasto: el Deploy Hook solo se llama si el build cabe en el tope, y cada build queda anotado antes de lanzarse.
describe("guardedDeploy", () => {
  it("lanza el build, lo anota y retiene el siguiente dentro del intervalo", async () => {
    const store = memoryStore();
    const deploy = vi.fn(async () => true);
    expect(await guardedDeploy({ store, deploy, limits, now: clock("2026-12-21T10:00:00Z") })).toEqual({ deployed: true });
    expect(store.value).toEqual({ lastAt: "2026-12-21T10:00:00.000Z", day: "2026-12-21", count: 1 });

    const logs: string[] = [];
    expect(await guardedDeploy({ store, deploy, limits, now: clock("2026-12-21T10:05:00Z"), log: (m) => logs.push(m) })).toEqual({ deployed: false, reason: "interval" });
    expect(deploy).toHaveBeenCalledTimes(1);
    expect(logs[0]).toContain("retenido");
  });

  it("al llegar al tope diario no llama al hook", async () => {
    const store = memoryStore({ lastAt: "2026-12-21T08:00:00.000Z", day: "2026-12-21", count: 2 });
    const deploy = vi.fn(async () => true);
    expect(await guardedDeploy({ store, deploy, limits, now: clock("2026-12-21T12:00:00Z") })).toEqual({ deployed: false, reason: "daily-cap" });
    expect(deploy).not.toHaveBeenCalled();
  });

  it("si el hook está saturado, el hueco queda gastado", async () => {
    const store = memoryStore();
    expect(await guardedDeploy({ store, deploy: async () => false, limits, now: clock("2026-12-21T10:00:00Z") })).toEqual({ deployed: false, reason: "rate-limited" });
    expect(store.value?.count).toBe(1);
  });

  it("si la caché falla, publica igualmente y lo deja en el log", async () => {
    const logs: string[] = [];
    const broken: LedgerStore = {
      read: async () => {
        throw new Error("caída");
      },
      write: async () => {
        throw new Error("caída");
      },
    };
    expect(await guardedDeploy({ store: broken, deploy: async () => true, limits, log: (m) => logs.push(m) })).toEqual({ deployed: true });
    expect(logs.join(" ")).toContain("sin tope");
    expect(logs.join(" ")).toContain("no se pudo guardar");
  });
});

describe("runtimeCacheLedger", () => {
  it("guarda y lee el registro con TTL, y descarta valores con otra forma", async () => {
    const data = new Map<string, unknown>();
    const setCalls: unknown[][] = [];
    const set = async (...args: [string, unknown, { ttl?: number }?]) => {
      setCalls.push(args);
      data.set(args[0], args[1]);
    };
    const cache = { get: async (k: string) => data.get(k) ?? null, set, delete: async () => {}, expireTag: async () => {} };
    const store = runtimeCacheLedger(cache);
    expect(await store.read()).toBeNull();
    const ledger = { lastAt: "2026-12-21T10:00:00.000Z", day: "2026-12-21", count: 1 };
    await store.write(ledger);
    expect(await store.read()).toEqual(ledger);
    expect(setCalls[0][2]).toMatchObject({ ttl: 2 * 24 * 3600 });
    data.set("deploy-ledger", { count: "mucho" });
    expect(await store.read()).toBeNull();
  });
});
