import { isQuiet } from "@/application/content/deployBudget";
import { stalePages } from "@/application/content/publishDecision";
import type { NotionGateway } from "./gateway";

export type SyncDeps = {
  gateway: NotionGateway;
  dataSourceId: string;
  builtAt: string; // generatedAt del snapshot desplegado
  builtIds: ReadonlySet<string>; // páginas (artículos, intros, home) que contiene
  deploy: () => Promise<boolean>; // build con tope (deployGuard); false = no se lanzó
  quietMs: number; // minutos sin ediciones antes de publicar
  now?: () => Date;
  log?: (msg: string) => void;
};

export type SyncResult = { stale: string[]; deployed: boolean; waiting?: boolean };

// Sincronización programada (ADR-0007): cada pocos minutos compara Notion con el despliegue actual y lanza un build solo
// si hay cambios sin publicar y Sofi lleva `quietMs` sin editar. Es la vía normal de publicar correcciones de páginas ya
// publicadas y la red de seguridad del webhook. Idempotente: sin cambios no gasta ningún build.
export async function syncContent(deps: SyncDeps): Promise<SyncResult> {
  const log = deps.log ?? (() => {});
  const now = (deps.now ?? (() => new Date()))();
  const pages = await deps.gateway.listPages(deps.dataSourceId);
  const stalePagesNow = stalePages(pages, deps.builtAt, deps.builtIds);
  const stale = stalePagesNow.map((p) => p.id);
  if (stale.length === 0) {
    log(`notion-sync: al día (snapshot de ${deps.builtAt})`);
    return { stale, deployed: false };
  }
  if (!isQuiet(stalePagesNow.map((p) => p.updatedAt), now, deps.quietMs)) {
    log(`notion-sync: ${stale.length} página(s) en edición, se publica cuando pasen ${deps.quietMs / 60_000} min sin cambios`);
    return { stale, deployed: false, waiting: true };
  }
  log(`notion-sync: ${stale.length} página(s) cambiadas desde ${deps.builtAt} sin publicar: ${stale.join(", ")}`);
  const deployed = await deps.deploy();
  log(deployed ? "notion-sync: build lanzado" : "notion-sync: build no lanzado (tope de builds o hook saturado), se reintentará en la próxima ejecución");
  return { stale, deployed };
}
