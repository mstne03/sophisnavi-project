import { verifyWebhookSignature } from "@notionhq/client";
import { deployDecision, type WebhookEventLike } from "@/application/content/publishDecision";
import type { NotionGateway } from "./gateway";

export type WebhookDeps = {
  verificationToken: string | undefined; // NOTION_WEBHOOK_SECRET
  gateway: NotionGateway;
  deploy: () => Promise<boolean>; // POST al Deploy Hook de Vercel; false = Vercel lo rechazó por saturación (429)
  scheduleDeploy: () => Promise<boolean>; // lanza el workflow que agrupa ediciones; false = sin configurar
  log?: (msg: string) => void;
};

export type WebhookResult = { status: number; body: { ok: boolean; deployed?: boolean; scheduled?: boolean; reason?: string } };

// Recibe un evento de Notion y, si afecta a lo publicado, dispara un build (ADR-0007).
// 1) Alta de la suscripción: Notion manda {verification_token} sin firma; se registra en los logs para copiarlo a Vercel.
// 2) Eventos: firma HMAC-SHA256 del cuerpo crudo con ese token; sin firma válida, 401 y nada más.
export async function handleNotionWebhook(rawBody: string, signature: string | null, deps: WebhookDeps): Promise<WebhookResult> {
  const log = deps.log ?? (() => {});
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return { status: 400, body: { ok: false, reason: "invalid json" } };
  }
  if (isVerification(json)) {
    log(`notion-webhook: verification_token recibido: ${json.verification_token}`);
    return { status: 200, body: { ok: true } };
  }
  if (!deps.verificationToken) return { status: 503, body: { ok: false, reason: "webhook not configured" } };
  if (!(await verifyWebhookSignature({ body: rawBody, signature, verificationToken: deps.verificationToken }))) {
    return { status: 401, body: { ok: false, reason: "bad signature" } };
  }
  if (!isEvent(json)) return { status: 400, body: { ok: false, reason: "invalid event" } };

  const page = json.entity.type === "page" ? await deps.gateway.getPageState(json.entity.id) : null;
  const decision = deployDecision(json, page);
  log(`notion-webhook: ${json.type} ${json.entity.id} estado=${page?.status ?? "-"} → ${decision}`);
  if (decision === "none") return { status: 200, body: { ok: true, deployed: false } };
  if (decision === "debounced") {
    // Si el workflow no se puede lanzar, se despliega al momento: mejor un build de más que una edición sin publicar.
    const scheduled = await deps.scheduleDeploy().catch((e: Error) => {
      log(`notion-webhook: no se pudo lanzar el workflow (${e.message}), se despliega al momento`);
      return false;
    });
    if (scheduled) return { status: 200, body: { ok: true, deployed: false, scheduled: true } };
    log("notion-webhook: workflow sin configurar (GITHUB_DISPATCH_TOKEN), se despliega al momento");
  }
  // Saturación del hook (ráfaga de ediciones): se responde 200 para que Notion no dé la suscripción por rota. El contenido
  // se lee en el build, así que los builds ya en cola lo recogen; lo que quede, lo recoge la sincronización programada.
  if (!(await deps.deploy())) {
    log("notion-webhook: Deploy Hook saturado (429), el cambio lo recogerá un build posterior o la sincronización diaria");
    return { status: 200, body: { ok: true, deployed: false, reason: "deploy hook rate limited" } };
  }
  return { status: 200, body: { ok: true, deployed: true } };
}

const isVerification = (j: unknown): j is { verification_token: string } =>
  typeof j === "object" && j !== null && typeof (j as { verification_token?: unknown }).verification_token === "string";

const isEvent = (j: unknown): j is WebhookEventLike => {
  if (typeof j !== "object" || j === null) return false;
  const e = j as { type?: unknown; entity?: { id?: unknown; type?: unknown } };
  return typeof e.type === "string" && typeof e.entity?.id === "string" && typeof e.entity?.type === "string";
};

// true = build lanzado; false = Vercel respondió 429 (límite de disparos por hora). Cualquier otro error, lanza.
export async function triggerDeployHook(url: string | undefined): Promise<boolean> {
  if (!url) throw new Error("VERCEL_DEPLOY_HOOK_URL no configurada");
  const res = await fetch(url, { method: "POST" });
  if (res.status === 429) return false;
  if (!res.ok) throw new Error(`Deploy Hook respondió ${res.status}`);
  return true;
}

// Lanza el workflow notion-publish (.github/workflows/notion-publish.yml): espera unos minutos y llama al Deploy Hook; cada
// lanzamiento cancela el anterior, así que una sesión de edición acaba en un único build. Token de grano fino con
// «Actions: write» solo en este repositorio. true = lanzado; false = sin token. Cualquier otro error, lanza.
export const PUBLISH_WORKFLOW_URL = "https://api.github.com/repos/mstne03/sophisnavi-project/actions/workflows/notion-publish.yml/dispatches";

export async function triggerPublishWorkflow(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const res = await fetch(PUBLISH_WORKFLOW_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    body: JSON.stringify({ ref: "main" }),
  });
  if (!res.ok) throw new Error(`GitHub respondió ${res.status}`);
  return true;
}
