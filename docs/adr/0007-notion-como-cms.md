---
llm-load-when: "Al tocar scripts/notion-pull.ts, src/infrastructure/notion/**, el webhook, el sitemap o cualquier cosa que lea contenido."
---

# ADR-0007 · Notion como CMS: build estático disparado por webhook

- **Status:** accepted
- **Date:** 2026-10-09
- **Supersedes:** la fase 1 del plan (panel propio sobre Supabase).

## Context

Sofi ya escribe en Notion. La base de datos «Web Sophisnavi» (data source `3f111aad-5e58-808b-8698-000b3e72fdae`) tiene las
columnas que fijan dónde va cada texto: `Estado` (Sin empezar / En proceso / Publicado), `Tipo` (Artículo / Introducción),
`Sección` (las seis secciones de la web más `Home`; `Teorías` y `Detrás de cámaras` caen en La saga), `Slug` y `Descripción`.
Marc pidió que Sofi gestione sus publicaciones desde Notion, con webhook, sin pasos manuales, y que la web siga siendo HTML
estático con SEO completo (canonical, Open Graph, JSON-LD, hreflang, sitemap).

## Decision

1. **Notion es la única fuente de contenido y el panel de Sofi.** Las seis secciones y sus descripciones cortas viven en
   `src/domain/content.ts`; todo lo demás (bienvenida, intro de cada sección, artículos, imágenes) viene de Notion.
2. **El contenido se descarga en el build, no en tiempo de ejecución.** `scripts/notion-pull.ts` corre antes de `next build`:
   lee las filas `Publicado`, pide cada página como Markdown (`GET /pages/{id}/markdown`, versión `2026-03-11`), lo normaliza
   a Markdown estándar, descarga las imágenes a `public/content/<pageId>/<n>.webp` (≤ 1200 px, sin EXIF) y escribe
   `data/content/content.json`. Sin `NOTION_TOKEN` el build usa el JSON versionado: el CI de forks y los clones sin
   credenciales siguen funcionando.
3. **Publicar = disparar un build.** `POST /api/notion/webhook` recibe los eventos de Notion, verifica la firma HMAC-SHA256
   con el `verification_token` y consulta el estado de la página (`src/application/content/publishDecision.ts`):
   - **Publicar, despublicar, borrar, restaurar, mover** o crear una página ya publicada: build al momento.
   - **Editar una página publicada** (texto u otras propiedades): nada. Notion manda eventos sin parar mientras se escribe y
     un build por evento llenó 10 GB de almacenamiento de funciones en Hobby; en Pro, además, cada build se paga. Esas
     ediciones las publica el cron (punto 5).
   - **Borradores:** nada.
4. **Si Notion falla, el build falla** y Vercel conserva el despliegue anterior. Nunca se publica una web a medias.
5. **Publicación programada (2026-12-20, plan Pro).** Un cron de Vercel (`vercel.json`) llama cada 10 min a
   `GET /api/notion/sync`, que compara `last_edited_time` de las filas con el `generatedAt` del snapshot desplegado. Si hay
   cambios que afectan a lo publicado **y** la última edición tiene al menos `PUBLISH_QUIET_MINUTES` (5), lanza el build: una
   sesión de escritura acaba en un único build. También recoge lo que el webhook no publicó (evento perdido, suscripción
   pausada, hook saturado; pasó el 2026-10-11 con «Los Sully»). Por eso el webhook responde 200 aunque no lance el build.
   Hasta el plan Pro era diario (Hobby no admite más).
6. **Tope de builds** (`src/application/content/deployBudget.ts`, `src/infrastructure/vercel/deployGuard.ts`). El webhook y
   el cron solo llegan al Deploy Hook a través de un tope guardado en la Runtime Cache del proyecto: como mínimo
   `DEPLOY_MIN_INTERVAL_MINUTES` (10) entre builds y como mucho `DEPLOY_MAX_PER_DAY` (12) al día UTC. Lo retenido lo
   publica el cron en una pasada posterior; pasado el tope diario, solo a mano. Motivo: en equipos de pago el Deploy Hook
   admite 450 disparos por hora y cada build cuesta ~0,03 $; un bucle o una ráfaga sin tope podría costar decenas de dólares
   en un día. Si la caché no responde se publica igualmente (lo dice el log): quedan el límite del hook y los avisos de gasto.
7. **Superficie expuesta.** El webhook no lee cuerpos de más de 64 KB, rechaza sin firma válida antes de consultar Notion y
   solo escribe el `verification_token` en los logs mientras falta `NOTION_WEBHOOK_SECRET` (para rehacer la suscripción, se
   borra antes la variable). El cron compara `CRON_SECRET` en tiempo constante. Las funciones corren en `fra1`.
Variables (solo servidor): `NOTION_TOKEN` (integración interna de solo lectura, compartida únicamente con la base de datos; en el portal de Notion se llama «conexión» de tipo API Token, no un *personal access token*),
`NOTION_WEBHOOK_SECRET`, `VERCEL_DEPLOY_HOOK_URL`, `CRON_SECRET`; opcionales `DEPLOY_MIN_INTERVAL_MINUTES`,
`DEPLOY_MAX_PER_DAY` y `PUBLISH_QUIET_MINUTES`. Ver `.env.example`.

## Consequences

- Entre que Sofi marca `Publicado` y la web cambia pasan unos minutos (el build), no segundos.
- Una corrección de una página publicada tarda entre 5 y 15 min más el build (calma + siguiente pasada del cron).
- Las ramas de Dependabot no generan preview en Vercel (`git.deploymentEnabled`): la CI de GitHub ya las valida.
- El contenido de Notion es entrada no confiable: se renderiza con `react-markdown` + `rehype-sanitize`, sin HTML crudo,
  con enlaces externos `rel="noopener noreferrer"`. Las imágenes se sirven desde el dominio propio (las URL de Notion caducan).
- `data/content/content.json` y `public/content/**` se versionan como instantánea; cada build con token los regenera.
- Renombrar el `Slug` de una página publicada cambia su URL (la antigua da 404). Se avisa en la descripción de la columna.
- El panel de demo (`/admin`), el seed de la fase 0 y el modelo de categorías desaparecen.
- Quedan fuera (pendiente): versión EN, redirecciones al renombrar, vista previa de borradores.

## Alternatives

- **Panel propio sobre Supabase (plan fase 1):** más control, pero duplica una herramienta que Sofi ya usa y añade auth,
  RLS y almacenamiento que hay que mantener.
- **Leer Notion en tiempo de ejecución (ISR + `revalidateTag`):** inmediato, pero la web dependería de la API de Notion en
  producción (3 peticiones/s, caídas) y las imágenes firmadas caducan a la hora.
- **Agrupar ediciones con un workflow de GitHub Actions (`sleep` + `cancel-in-progress`):** se probó en la PR #60 cuando
  Hobby solo permitía un cron diario. Con Pro el cron de Vercel hace lo mismo sin token de GitHub ni secretos duplicados.
- **Commit automático desde GitHub Actions:** choca con la protección de `main` (PR obligatoria) y mete un token de GitHub en Vercel.
