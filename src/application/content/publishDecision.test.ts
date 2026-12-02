import { describe, expect, it } from "vitest";
import { deployDecision, stalePages, type PageState, type PageSummary } from "./publishDecision";

const ev = (type: string, updated_properties?: string[]) => ({ type, entity: { id: "p1", type: "page" }, data: { updated_properties } });
const published: PageState = { inTrash: false, status: "Publicado", statusPropertyId: "O2dmOw" };
const draft: PageState = { inTrash: false, status: "En proceso", statusPropertyId: "O2dmOw" };

// Protege: publicar o despublicar sale al momento; editar una página publicada se agrupa en un único build; los
// borradores no gastan builds.
describe("deployDecision", () => {
  it("ignora entidades que no son páginas", () => {
    expect(deployDecision({ type: "page.content_updated", entity: { id: "x", type: "database" } }, published)).toBe("none");
  });

  it("despliega al momento si la página desapareció o está en la papelera", () => {
    expect(deployDecision(ev("page.content_updated"), null)).toBe("now");
    expect(deployDecision(ev("page.content_updated"), { ...draft, inTrash: true })).toBe("now");
  });

  it("despliega al momento ante borrado, restauración o movimiento", () => {
    for (const t of ["page.deleted", "page.undeleted", "page.moved"]) expect(deployDecision(ev(t), draft)).toBe("now");
  });

  it("despliega al momento cuando cambia la propiedad Estado, publique o despublique", () => {
    expect(deployDecision(ev("page.properties_updated", ["O2dmOw"]), draft)).toBe("now");
    expect(deployDecision(ev("page.properties_updated", ["O2dmOw", "title"]), published)).toBe("now");
  });

  it("agrupa las ediciones de una página publicada, de contenido o de otras propiedades", () => {
    expect(deployDecision(ev("page.content_updated"), published)).toBe("debounced");
    expect(deployDecision(ev("page.properties_updated", ["title"]), published)).toBe("debounced");
    expect(deployDecision(ev("page.properties_updated", ["title"]), { ...published, statusPropertyId: null })).toBe("debounced");
  });

  it("las ediciones de borradores no despliegan", () => {
    expect(deployDecision(ev("page.content_updated"), draft)).toBe("none");
    expect(deployDecision(ev("page.properties_updated", ["title"]), draft)).toBe("none");
    expect(deployDecision(ev("page.properties_updated", ["title"]), { ...draft, statusPropertyId: null })).toBe("none");
  });

  it("despliega al momento una página que nace publicada, no un borrador nuevo", () => {
    expect(deployDecision(ev("page.created"), published)).toBe("now");
    expect(deployDecision(ev("page.created"), draft)).toBe("none");
  });

  it("ignora bloqueos y tipos desconocidos", () => {
    expect(deployDecision(ev("page.locked"), published)).toBe("none");
    expect(deployDecision(ev("comment.created"), published)).toBe("none");
  });
});

// Protege: la red de seguridad solo redespliega por cambios posteriores al build que tocan lo publicado.
describe("stalePages", () => {
  const builtAt = "2026-10-11T14:30:00.000Z";
  const page = (id: string, updatedAt: string, status: string | null = "Publicado", inTrash = false): PageSummary => ({ id, updatedAt, status, inTrash });

  it("detecta publicadas editadas tras el build y páginas del snapshot que se despublicaron o borraron", () => {
    const pages = [
      page("vieja", "2026-10-11T14:00:00.000Z"),
      page("sully", "2026-10-11T14:56:00.000Z"),
      page("retirada", "2026-10-11T15:00:00.000Z", "En proceso"),
      page("papelera", "2026-10-11T15:00:00.000Z", null, true),
      page("borrador", "2026-10-11T15:00:00.000Z", "En proceso"),
    ];
    const stale = stalePages(pages, builtAt, new Set(["vieja", "sully", "retirada", "papelera"]));
    expect(stale.map((p) => p.id)).toEqual(["sully", "retirada", "papelera"]);
  });

  it("sin cambios posteriores al build no hay nada desfasado", () => {
    expect(stalePages([page("a", builtAt)], builtAt, new Set(["a"]))).toEqual([]);
  });
});
