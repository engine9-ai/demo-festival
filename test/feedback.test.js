import { test } from "node:test";
import assert from "node:assert";
import { FOLIO_FEEDBACK_URL, ReportError, buildReport, sendToFolio } from "../src/lib/feedbackReport.ts";

const SITE = "https://festival.engine9.ai";
const ctx = { folder: "engine9/Feedback test", reporter: { email: "pat@example.com", name: "Pat" }, siteOrigin: SITE, userAgent: "Mozilla/5.0" };

test("a report names the signed-in person, this site's page, and the folder", () => {
  const r = buildReport({ kind: "design", text: " Overlaps ", page_url: `${SITE}/lineup?day=1`, viewport: "390x844", reporter: { email: "someone@else.com" } }, ctx);
  assert.deepEqual(r, { folder: "engine9/Feedback test", kind: "design", text: "Overlaps", page_url: `${SITE}/lineup?day=1`, reporter: { email: "pat@example.com", name: "Pat" }, viewport: "390x844", user_agent: "Mozilla/5.0" });
});

test("bad reports, other sites' pages and signed-out people are refused", () => {
  const code = (input, c = ctx) => {
    try {
      buildReport(input, c);
      return "ok";
    } catch (e) {
      assert.ok(e instanceof ReportError);
      return `${e.status} ${e.code}`;
    }
  };
  const ok = { kind: "function", text: "Broken", page_url: `${SITE}/tickets` };
  assert.equal(code(ok), "ok");
  assert.equal(code({ ...ok, kind: "other" }), "400 invalid");
  assert.equal(code({ ...ok, text: "  " }), "400 invalid");
  assert.equal(code({ ...ok, page_url: "https://evil.example/x" }), "400 invalid");
  assert.equal(code({ ...ok, page_url: "nope" }), "400 invalid");
  assert.equal(code(null), "400 invalid");
  assert.equal(code(ok, { ...ctx, reporter: {} }), "401 sign_in_required");
  assert.equal(buildReport({ ...ok, viewport: "<script>" }, ctx).viewport, undefined);
});

test("the key goes only to Folio's fixed address, in the Authorization header", async () => {
  const calls = [];
  const answer = (status, body) => async (url, init) => {
    calls.push({ url, init });
    return Response.json(body, { status });
  };
  const report = buildReport({ kind: "design", text: "x", page_url: `${SITE}/` }, ctx);
  const out = await sendToFolio(report, "folio_fbk_secret", answer(201, { folio_id: "fol-1", url: "https://folio.engine9.ai/f/fol-1" }));
  assert.deepEqual(out, { folio_id: "fol-1", url: "https://folio.engine9.ai/f/fol-1" });
  assert.equal(calls[0].url, FOLIO_FEEDBACK_URL);
  assert.equal(calls[0].init.headers.Authorization, "Bearer folio_fbk_secret");
  assert.ok(!calls[0].init.body.includes("folio_fbk_secret"), "never in the body");

  await assert.rejects(() => sendToFolio(report, "k", answer(400, { error: "invalid", message: "kind is one of design, function." })), /kind is one of/);
  const refused = await sendToFolio(report, "folio_fbk_secret", answer(401, { error: "invalid_key", message: "That portal key is not valid" })).catch((e) => e);
  assert.equal(refused.code, "folio_refused");
  assert.ok(!refused.message.includes("folio_fbk_secret"));
  const down = await sendToFolio(report, "k", async () => { throw new TypeError("fetch failed"); }).catch((e) => e);
  assert.equal(down.code, "folio_unreachable");
});
