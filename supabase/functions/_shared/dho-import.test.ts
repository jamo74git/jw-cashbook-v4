import { importHandler, type ImportDependencies } from "./dho-import.ts";

const op = "12345678-1234-1234-1234-123456789abc";
const actor = "98765432-1234-1234-1234-123456789abc";
const origin = "https://cashbook.example.invalid";
const envelope = { mode: "commit", apostleship_code: "A1", operation_id: op, preview_hash: "0".repeat(64), rows: [{}] };

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function mock(overrides: Partial<ImportDependencies> = {}): ImportDependencies {
  return {
    origins: new Set([origin]),
    async getActor() { return { data: { id: actor, aal: "aal2" }, error: null }; },
    async runBatch() { return { data: { operation_id: op, can_commit: true, rows: [{ row_number: 2, status: "reserved" }] }, error: null }; },
    async step() { return { data: null, error: { code: "not_expected" } }; },
    async invite() { throw new Error("Not expected"); },
    ...overrides,
  };
}
function post(body: string | ReadableStream<Uint8Array>, headers: Record<string, string> = {}) {
  return new Request("https://edge.example.invalid", {
    method: "POST", headers: { Authorization: "Bearer test", "Content-Type": "application/json", Origin: origin, ...headers },
    body,
  });
}

Deno.test("authenticate and enforce origin before database processing", async () => {
  let called = false;
  const route = importHandler("congregations", mock({
    async getActor() { return { data: null, error: { code: "bad_token" } }; },
    async runBatch() { called = true; throw new Error("Unexpected write"); },
  }));
  equal((await route(post("{}", { Origin: "https://other.example.invalid" }))).status, 403);
  equal((await route(post("{}"))).status, 401);
  equal(called, false);
});
Deno.test("require an MFA (aal2) session before any database processing", async () => {
  let called = false;
  const route = importHandler("congregations", mock({
    async getActor() { return { data: { id: actor, aal: "aal1" }, error: null }; },
    async runBatch() { called = true; throw new Error("Unexpected write"); },
  }));
  const r = await route(post(JSON.stringify(envelope)));
  equal(r.status, 403);
  equal((await r.json()).error, { code: "MFA_REQUIRED" });
  equal(called, false);
});
Deno.test("reject malformed or oversized uploads without calling SQL", async () => {
  let called = false;
  const route = importHandler("officers", mock({
    async runBatch() { called = true; throw new Error("Unexpected write"); },
  }));
  equal((await route(post("{"))).status, 400);
  equal((await route(post(JSON.stringify({ ...envelope, admin: true })))).status, 400);
  equal((await route(post("{}", { "Content-Type": "text/plain" }))).status, 415);
  const large = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(131073)); c.close(); } });
  equal((await route(post(large))).status, 413);
  equal(called, false);
});
Deno.test("DHO SQL authorization and unexpected failures return sanitized results", async () => {
  const denied = importHandler("officers", mock({
    async runBatch() { return { data: null, error: { code: "42501", message: "private text" } }; },
  }));
  let r = await denied(post(JSON.stringify(envelope)));
  equal(r.status, 403);
  equal((await r.json()).error, { code: "IMPORT_SCOPE_FORBIDDEN" });
  const failure = importHandler("officers", mock({
    async runBatch() { throw new Error("private text"); },
  }));
  r = await failure(post(JSON.stringify(envelope)));
  equal(r.status, 500);
  equal((await r.json()).error, { code: "IMPORT_SERVER_ERROR" });
});
Deno.test("lost invitation response never resends and does not expose address", async () => {
  let started = false, attempts = 0;
  const route = importHandler("users", mock({
    async step(params) {
      equal(params.p_actor, actor);
      equal(params.p_step, "claim");
      if (started) return { data: { status: "needs_review" }, error: null };
      started = true;
      return { data: { status: "send", email: "person@example.invalid", marker: "private" }, error: null };
    },
    async invite() { attempts++; throw new Error("Provider disconnected"); },
  }));
  const first = await (await route(post(JSON.stringify(envelope)))).json();
  const second = await (await route(post(JSON.stringify(envelope)))).json();
  equal(first.rows, [{ row_number: 2, status: "check_or_resume" }]);
  equal(second.rows, [{ row_number: 2, status: "needs_review" }]);
  equal(attempts, 1);
});
