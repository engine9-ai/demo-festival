import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { ReportError, buildReport, sendToFolio } from "../../lib/feedbackReport";

/**
 * POST /admin/feedback: a report from the Report a problem panel (src/components/FeedbackPanel.astro), sent on to
 * Folio. Under /admin, so the middleware's `requireRole` has already let only Admins in (a 401 or 403 JSON answer
 * otherwise). The reporter is the signed-in person, never something the page says.
 *
 * Settings, both Worker secrets (`wrangler secret put …`), so neither is in this public repository:
 *   FOLIO_FEEDBACK_KEY     the portal key made on Folio's /keys page
 *   FOLIO_FEEDBACK_FOLDER  the Folio folder reports go into (the key must cover it)
 */
export const POST: APIRoute = async ({ request, url, locals }) => {
  const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
  // Only this site's own pages may post here (the session cookie would otherwise ride along from another site).
  if (request.headers.get("origin") !== url.origin) return reply(403, { error: "cross_site", message: "Reports are sent from this site's pages." });
  const vars = env as unknown as Record<string, string | undefined>;
  const key = vars.FOLIO_FEEDBACK_KEY;
  const folder = vars.FOLIO_FEEDBACK_FOLDER;
  if (!key || !folder) return reply(503, { error: "not_configured", message: "Reporting is not set up on this site yet." });
  const session = locals.session;
  try {
    const report = buildReport(await request.json().catch(() => null), {
      folder,
      reporter: { email: session?.email ?? null, name: (session as { name?: string } | null)?.name ?? null },
      siteOrigin: url.origin,
      userAgent: request.headers.get("user-agent"),
    });
    return reply(201, await sendToFolio(report, key));
  } catch (e) {
    if (e instanceof ReportError) return reply(e.status, { error: e.code, message: e.message });
    throw e;
  }
};
