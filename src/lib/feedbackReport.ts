/**
 * Reports from this site to Folio: the part with no Cloudflare imports, so it can be tested on its own.
 *
 * The pattern, for any site that sends reports to Folio (an agency's client portal, say):
 *
 *   browser ──(the person's own session)──▶ this site's server ──(portal key)──▶ Folio POST /feedback
 *
 * The page posts to this site's own route (`/admin/feedback`, behind the Admin gate in src/middleware.ts). The
 * route names the reporter from the verified session, adds the portal key, and sends the report on. The key is a
 * Worker secret: it never reaches a page, and Folio refuses any request that comes from a browser.
 */

/** Folio's address is fixed here, never taken from a request or an editable setting, so the key goes nowhere else. */
export const FOLIO_FEEDBACK_URL = "https://folio.engine9.ai/feedback";

export const REPORT_KINDS = ["design", "function"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export class ReportError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * The JSON Folio expects, from what the page sent and who is signed in. Throws ReportError for anything to fix.
 * `siteOrigin`: reports are only about this site's own pages.
 */
export function buildReport(
  input: unknown,
  { folder, reporter, siteOrigin, userAgent }: { folder: string; reporter: { email?: string | null; name?: string | null }; siteOrigin: string; userAgent?: string | null },
) {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const kind = String(body.kind ?? "");
  if (!(REPORT_KINDS as readonly string[]).includes(kind)) throw new ReportError(400, "invalid", "Choose Design or Function.");
  const text = String(body.text ?? "").trim();
  if (!text) throw new ReportError(400, "invalid", "Say what is wrong.");
  if (text.length > 10000) throw new ReportError(400, "invalid", "Keep it under 10,000 characters.");
  let page: URL;
  try {
    page = new URL(String(body.page_url ?? ""));
  } catch {
    throw new ReportError(400, "invalid", "The page address is missing.");
  }
  if (page.origin !== siteOrigin) throw new ReportError(400, "invalid", "Reports are only about this site's pages.");
  if (!reporter.email) throw new ReportError(401, "sign_in_required", "Sign in to report a problem.");
  const viewport = typeof body.viewport === "string" && /^\d{2,5}x\d{2,5}$/.test(body.viewport) ? body.viewport : undefined;
  return {
    folder,
    kind: kind as ReportKind,
    text,
    page_url: page.href,
    reporter: { email: reporter.email, ...(reporter.name ? { name: reporter.name } : {}) },
    ...(viewport ? { viewport } : {}),
    ...(userAgent ? { user_agent: userAgent.slice(0, 400) } : {}),
  };
}

/** Send a report to Folio. Returns Folio's { folio_id, url }, or throws ReportError with a message for the person. */
export async function sendToFolio(report: ReturnType<typeof buildReport>, key: string, fetcher: typeof fetch = fetch) {
  let res: Response;
  try {
    res = await fetcher(FOLIO_FEEDBACK_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(report),
    });
  } catch {
    throw new ReportError(502, "folio_unreachable", "Folio did not answer. Try again in a moment.");
  }
  const out = (await res.json().catch(() => ({}))) as { folio_id?: string; url?: string; error?: string; message?: string };
  if (res.status === 201 && out.folio_id) return { folio_id: out.folio_id, url: out.url ?? null };
  // Never echo the key; Folio's own message says what was wrong with the report.
  console.error("folio feedback refused", res.status, out.error);
  if (res.status === 400) throw new ReportError(400, "invalid", out.message || "Folio did not accept the report.");
  throw new ReportError(502, "folio_refused", "The report could not be filed. The site's Folio key may need checking.");
}
