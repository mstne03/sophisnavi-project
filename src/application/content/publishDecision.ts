// Decide qué hace un evento de webhook de Notion (ADR-0007). Pura: el estado de la página lo aporta quien llama.
// - "now": publicar, despublicar, borrar, restaurar o mover. Es un evento suelto y se espera verlo al momento.
// - "debounced": editar una página publicada. Notion manda eventos sin parar mientras se escribe; se agrupan y se lanza
//   un único build cuando dejan de llegar (workflow notion-publish de GitHub Actions).
// - "none": no afecta a lo publicado (borradores, bloqueos, comentarios…).

export type WebhookEventLike = {
  type: string;
  entity: { id: string; type: string };
  data?: { updated_properties?: string[] };
};

// null = la página ya no se puede leer (borrada o fuera del alcance de la integración).
export type PageState = { inTrash: boolean; status: string | null; statusPropertyId: string | null } | null;

export type DeployDecision = "now" | "debounced" | "none";

export const PUBLISHED = "Publicado";

export function deployDecision(event: WebhookEventLike, page: PageState): DeployDecision {
  if (event.entity.type !== "page") return "none";
  if (page === null || page.inTrash) return "now";
  const published = page.status === PUBLISHED;
  switch (event.type) {
    case "page.deleted":
    case "page.undeleted":
    case "page.moved":
      return "now";
    case "page.properties_updated": {
      // Cambió Estado: publica o despublica. Sin el id de la propiedad no se sabe; se trata como una edición más.
      const changedStatus = page.statusPropertyId !== null && (event.data?.updated_properties ?? []).includes(page.statusPropertyId);
      if (changedStatus) return "now";
      return published ? "debounced" : "none";
    }
    case "page.content_updated":
      return published ? "debounced" : "none";
    case "page.created":
      // Una página que nace publicada (p. ej. al duplicar una publicada).
      return published ? "now" : "none";
    default:
      return "none";
  }
}

// Red de seguridad del webhook: un evento se puede perder (Deploy Hook saturado, suscripción pausada por Notion, caída).
// Una página está desfasada si se editó después del build desplegado y afecta a lo publicado: está publicada ahora, o
// estaba en el snapshot (se despublicó, borró o movió). Los borradores que nunca se publicaron no cuentan.
export type PageSummary = { id: string; status: string | null; inTrash: boolean; updatedAt: string };

export function stalePages(pages: PageSummary[], builtAt: string, builtIds: ReadonlySet<string>): PageSummary[] {
  return pages.filter((p) => p.updatedAt > builtAt && (p.status === PUBLISHED || builtIds.has(p.id)));
}
