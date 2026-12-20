import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeployLedger } from "@/application/content/deployBudget";
import { publishDeploy } from "./publishDeploy";

afterEach(() => vi.unstubAllGlobals());

// Protege: el webhook y el cron solo llegan al Deploy Hook a través del tope, con los límites de las variables de entorno.
describe("publishDeploy", () => {
  it("llama al Deploy Hook la primera vez y retiene la segunda dentro del intervalo configurado", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    let value: DeployLedger | null = null;
    const store = { read: async () => value, write: async (l: DeployLedger) => void (value = l) };
    const deploy = publishDeploy({ VERCEL_DEPLOY_HOOK_URL: "https://hook", DEPLOY_MIN_INTERVAL_MINUTES: "30" }, () => {}, store);
    expect(await deploy()).toBe(true);
    expect(await deploy()).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]).toEqual(["https://hook", { method: "POST" }]);
  });
});
