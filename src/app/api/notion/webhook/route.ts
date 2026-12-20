import { createNotionGateway } from "@/infrastructure/notion/gateway";
import { handleNotionWebhook } from "@/infrastructure/notion/webhook";
import { publishDeploy } from "@/infrastructure/vercel/publishDeploy";

// Webhook de Notion → Deploy Hook de Vercel (ADR-0007). Variables: NOTION_TOKEN, NOTION_WEBHOOK_SECRET, VERCEL_DEPLOY_HOOK_URL
// y los topes de builds (DEPLOY_MIN_INTERVAL_MINUTES, DEPLOY_MAX_PER_DAY).

// Los eventos de Notion pesan unos cientos de bytes: un cuerpo mayor no es de Notion y no se lee.
const MAX_BODY_BYTES = 64 * 1024;

export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return Response.json({ ok: false, reason: "payload too large" }, { status: 413 });
  const rawBody = await request.text(); // crudo: la firma se calcula sobre los bytes recibidos
  const result = await handleNotionWebhook(rawBody, request.headers.get("x-notion-signature"), {
    verificationToken: process.env.NOTION_WEBHOOK_SECRET,
    gateway: createNotionGateway(process.env.NOTION_TOKEN ?? ""),
    deploy: publishDeploy(),
    log: console.log,
  });
  return Response.json(result.body, { status: result.status });
}
