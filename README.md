# sophisnavi.com

Portal en español sobre Avatar de Sofi (@sophisnavi). Next 16, HTML estático, contenido gestionado desde Notion.

## Cómo funciona el contenido (ADR-0007)

1. Sofi escribe en la base de datos de Notion «Web Sophisnavi» y pone `Estado = Publicado`.
2. Publicar, despublicar, borrar o mover: Notion avisa a `POST /api/notion/webhook` y se dispara un build en Vercel.
   Correcciones de páginas ya publicadas: un cron cada 10 min (`GET /api/notion/sync`, `vercel.json`) compara Notion con
   el despliegue y lanza un build cuando Sofi lleva 5 min sin editar. También recoge lo que el webhook no publicó.
   Todo build pasa por un tope (10 min entre builds, 12 al día) para que el gasto de Vercel no se dispare.
3. El build ejecuta `scripts/notion-pull.ts` (descarga páginas e imágenes a `data/content/` y `public/content/`) y después `next build`.
4. Páginas, `sitemap.xml`, `robots.txt` y las imágenes Open Graph se generan desde ese contenido.

Columnas de Notion que manda el servicio: `Vlog` (título), `Estado`, `Tipo` (Artículo / Introducción), `Sección`
(Pandora, Personajes, Clanes y culturas, La saga, Colección, Vida fan, Teorías, Detrás de cámaras, Home), `Slug`, `Descripción`.

## Desarrollo

```bash
pnpm install
cp .env.example .env.local   # rellena NOTION_TOKEN para descargar contenido real; sin él se usa el JSON versionado
pnpm dev
```

Comandos: `pnpm content:pull` (descarga de Notion), `pnpm build`, `pnpm test`, `pnpm e2e`, `pnpm lhci`, `pnpm dod` (todo).

Documentación: `docs/plan.md`, `docs/progress.md`, `docs/standards.md`, `docs/adr/`.
