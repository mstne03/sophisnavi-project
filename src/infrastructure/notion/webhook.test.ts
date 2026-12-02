import { signWebhookPayload } from "@notionhq/client";
import { describe, expect, it, vi } from "vitest";
import type { NotionGateway } from "./gateway";
import { handleNotionWebhook, PUBLISH_WORKFLOW_URL, triggerDeployHook, triggerPublishWorkflow, type WebhookDeps } from "./webhook";

const TOKEN = "secret_test";
const event = (type: string, extra: object = {}) => JSON.stringify({ type, entity: { id: "p1", type: "page" }, data: { parent: { id: "db", type: "database" }, ...extra } });

function deps(status: string | null = "Publicado"): WebhookDeps & { deployed: number; scheduled: number; logs: string[] } {
  const d = {
    verificationToken: TOKEN,
    gateway: { getPageState: async () => (status === null ? null : { inTrash: false, status, statusPropertyId: "O2dmOw" }) } as unknown as NotionGateway,
    deployed: 0,
    scheduled: 0,
    logs: [] as string[],
    deploy: async () => {
      d.deployed += 1;
      return true;
    },
    scheduleDeploy: async () => {
      d.scheduled += 1;
      return true;
    },
    log: (m: string) => d.logs.push(m),
  };
  return d;
}

// Protege: sin firma válida nunca se despliega (el endpoint es público); con firma, solo si el evento afecta a lo publicado.
describe("handleNotionWebhook", () => {
  it("acepta el alta de la suscripción y deja el token en los logs", async () => {
    const d = deps();
    const r = await handleNotionWebhook(JSON.stringify({ verification_token: "secret_abc" }), null, d);
    expect(r).toEqual({ status: 200, body: { ok: true } });
    expect(d.logs[0]).toContain("secret_abc");
    expect(d.deployed).toBe(0);
  });

  it("rechaza cuerpos que no son JSON, firmas ausentes o incorrectas, y no despliega", async () => {
    const d = deps();
    expect((await handleNotionWebhook("{nope", null, d)).status).toBe(400);
    expect((await handleNotionWebhook(event("page.content_updated"), null, d)).status).toBe(401);
    expect((await handleNotionWebhook(event("page.content_updated"), "sha256=00", d)).status).toBe(401);
    const body = event("page.content_updated");
    const signedOther = await signWebhookPayload({ body, verificationToken: "otro" });
    expect((await handleNotionWebhook(body, signedOther, d)).status).toBe(401);
    expect(d.deployed).toBe(0);
  });

  it("responde 503 si el secreto aún no está configurado", async () => {
    const d = { ...deps(), verificationToken: undefined };
    expect((await handleNotionWebhook(event("page.content_updated"), "sha256=x", d)).status).toBe(503);
  });

  it("con firma válida despliega al momento al publicar o despublicar", async () => {
    const d = deps("Publicado");
    const body = event("page.properties_updated", { updated_properties: ["O2dmOw"] });
    const sig = await signWebhookPayload({ body, verificationToken: TOKEN });
    expect(await handleNotionWebhook(body, sig, d)).toEqual({ status: 200, body: { ok: true, deployed: true } });
    expect([d.deployed, d.scheduled]).toEqual([1, 0]);

    const gone = deps(null);
    expect((await handleNotionWebhook(body, sig, gone)).body.deployed).toBe(true);
  });

  it("agrupa las ediciones de una página publicada en el workflow, y las de borradores no despliegan", async () => {
    const body = event("page.content_updated");
    const sig = await signWebhookPayload({ body, verificationToken: TOKEN });
    const d = deps("Publicado");
    expect(await handleNotionWebhook(body, sig, d)).toEqual({ status: 200, body: { ok: true, deployed: false, scheduled: true } });
    expect([d.deployed, d.scheduled]).toEqual([0, 1]);

    const draft = deps("En proceso");
    expect(await handleNotionWebhook(body, sig, draft)).toEqual({ status: 200, body: { ok: true, deployed: false } });
    expect([draft.deployed, draft.scheduled]).toEqual([0, 0]);
  });

  it("si el workflow no está configurado o falla, despliega al momento", async () => {
    const body = event("page.content_updated");
    const sig = await signWebhookPayload({ body, verificationToken: TOKEN });
    const unset = deps("Publicado");
    unset.scheduleDeploy = async () => false;
    expect((await handleNotionWebhook(body, sig, unset)).body).toEqual({ ok: true, deployed: true });
    expect(unset.deployed).toBe(1);

    const failing = deps("Publicado");
    failing.scheduleDeploy = async () => Promise.reject(new Error("GitHub respondió 401"));
    expect((await handleNotionWebhook(body, sig, failing)).body).toEqual({ ok: true, deployed: true });
    expect(failing.deployed).toBe(1);
    expect(failing.logs.join("\n")).toContain("401");
  });

  it("si el Deploy Hook está saturado responde 200 sin desplegar, para que Notion no pause la suscripción", async () => {
    const d = { ...deps("Publicado"), deploy: async () => false };
    const body = event("page.properties_updated", { updated_properties: ["O2dmOw"] });
    const sig = await signWebhookPayload({ body, verificationToken: TOKEN });
    expect(await handleNotionWebhook(body, sig, d)).toEqual({ status: 200, body: { ok: true, deployed: false, reason: "deploy hook rate limited" } });
    expect(d.logs.at(-1)).toContain("saturado");
  });

  it("rechaza un JSON firmado que no tiene forma de evento", async () => {
    const body = JSON.stringify({ hola: 1 });
    const sig = await signWebhookPayload({ body, verificationToken: TOKEN });
    expect((await handleNotionWebhook(body, sig, deps())).status).toBe(400);
  });
});

describe("triggerDeployHook", () => {
  it("hace POST a la URL y falla si no está configurada o Vercel responde error", async () => {
    const fetchMock = vi.fn(async () => new Response("", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await triggerDeployHook("https://api.vercel.com/v1/integrations/deploy/x/y")).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith("https://api.vercel.com/v1/integrations/deploy/x/y", { method: "POST" });
    await expect(triggerDeployHook(undefined)).rejects.toThrow(/no configurada/);
    vi.stubGlobal("fetch", async () => new Response("", { status: 429 }));
    expect(await triggerDeployHook("https://x")).toBe(false); // saturado: no es un error, lo decide quien llama
    vi.stubGlobal("fetch", async () => new Response("", { status: 500 }));
    await expect(triggerDeployHook("https://x")).rejects.toThrow(/500/);
    vi.unstubAllGlobals();
  });
});

describe("triggerPublishWorkflow", () => {
  it("lanza el workflow en main con el token, devuelve false sin token y falla si GitHub responde error", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await triggerPublishWorkflow("ghp_x")).toBe(true);
    const [url, init = {}] = fetchMock.mock.calls[0];
    expect(url).toBe(PUBLISH_WORKFLOW_URL);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer ghp_x");
    expect(JSON.parse(init.body as string)).toEqual({ ref: "main" });
    expect(await triggerPublishWorkflow(undefined)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.stubGlobal("fetch", async () => new Response("", { status: 403 }));
    await expect(triggerPublishWorkflow("ghp_x")).rejects.toThrow(/403/);
    vi.unstubAllGlobals();
  });
});
