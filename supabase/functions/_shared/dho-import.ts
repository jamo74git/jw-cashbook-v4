export type Kind = "congregations" | "officers" | "users";
type RowResult = { row_number: number; status: string; id?: string };
type BatchResult = { operation_id: string | null; can_commit: boolean; preview_hash?: string; rows: RowResult[] };
type ErrorValue = { code?: string; message?: string };
type DbResult<T> = Promise<{ data: T | null; error: ErrorValue | null }>;
export interface ImportDependencies {
  // FEAT-004: `aal` is the Authenticator Assurance Level read from the caller's
  // verified access token. Imports are Super-Admin-only, so an aal2 (MFA-verified)
  // session is required — the handler denies anything else fail-closed.
  getActor(token: string): DbResult<{ id: string; aal: string | null }>;
  runBatch(token: string, params: Record<string, unknown>): DbResult<BatchResult>;
  step(params: Record<string, unknown>): DbResult<{ status: string; email?: string; marker?: string }>;
  invite(email: string, marker: string): DbResult<{ id: string }>;
  origins: ReadonlySet<string>;
}

const MAX_BODY = 128 * 1024;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const isRecord = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === "object" && !Array.isArray(x);

class RequestError extends Error {
  constructor(public readonly status: number, public readonly code: string) { super(code); }
}

async function readBody(req: Request): Promise<unknown> {
  if (Number(req.headers.get("content-length")) > MAX_BODY) {
    throw new RequestError(413, "REQUEST_TOO_LARGE");
  }
  const reader = req.body?.getReader();
  if (!reader) throw new RequestError(400, "INVALID_JSON");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let json = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > MAX_BODY) {
        // Cancellation failure cannot override the size response.
        void reader.cancel().catch(() => undefined);
        throw new RequestError(413, "REQUEST_TOO_LARGE");
      }
      json += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } catch (e) {
    if (e instanceof RequestError) throw e;
    throw new RequestError(400, "INVALID_JSON");
  } finally { reader.releaseLock(); }
}

function dbFailure(e: ErrorValue): never {
  if (e.code === "42501") throw new RequestError(403, "IMPORT_SCOPE_FORBIDDEN");
  if (e.code === "22023") throw new RequestError(400, "INVALID_OR_CHANGED_IMPORT");
  if (e.code === "23505") throw new RequestError(409, "IMPORT_CONFLICT_REVALIDATE");
  throw new RequestError(500, "IMPORT_SERVER_ERROR");
}

export function importHandler(kind: Kind, deps: ImportDependencies) {
  return async (req: Request): Promise<Response> => {
    const request_id = crypto.randomUUID();
    const origin = req.headers.get("origin");
    const headers = new Headers({
      "Content-Type": "application/json", "Cache-Control": "no-store", Vary: "Origin",
      "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    });
    if (origin && deps.origins.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
    const json = (status: number, body: object) =>
      new Response(JSON.stringify({ request_id, ...body }), { status, headers });
    try {
      if (origin && !deps.origins.has(origin)) throw new RequestError(403, "ORIGIN_NOT_ALLOWED");
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
      if (req.method !== "POST") {
        headers.set("Allow", "POST, OPTIONS");
        throw new RequestError(405, "METHOD_NOT_ALLOWED");
      }
      const token = req.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
      if (!token) throw new RequestError(401, "UNAUTHORIZED");
      const actor = await deps.getActor(token);
      if (actor.error || !actor.data) throw new RequestError(401, "UNAUTHORIZED");
      // Super-Admin-only imports require an MFA-verified (aal2) session (FEAT-004).
      if (actor.data.aal !== "aal2") throw new RequestError(403, "MFA_REQUIRED");
      if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
        throw new RequestError(415, "JSON_REQUIRED");
      }
      const body = await readBody(req);
      if (!isRecord(body) || Object.keys(body).some((k) =>
        !["mode", "apostleship_code", "rows", "operation_id", "preview_hash"].includes(k)) ||
        (body.mode !== "validate" && body.mode !== "commit") ||
        typeof body.apostleship_code !== "string" || !body.apostleship_code ||
        body.apostleship_code !== body.apostleship_code.trim() || body.apostleship_code.length > 200 ||
        !Array.isArray(body.rows) || !body.rows.length || body.rows.length > (kind === "users" ? 20 : 100) ||
        (body.mode === "commit" && (
          typeof body.operation_id !== "string" || !uuid.test(body.operation_id) ||
          typeof body.preview_hash !== "string" || !/^[0-9a-f]{64}$/.test(body.preview_hash)
        ))) throw new RequestError(400, "INVALID_IMPORT_REQUEST");
      const result = await deps.runBatch(token, {
        p_kind: kind, p_mode: body.mode, p_apostleship_code: body.apostleship_code,
        p_rows: body.rows, p_operation_id: body.mode === "commit" ? body.operation_id : null,
        p_preview_hash: body.mode === "commit" ? body.preview_hash : null,
      });
      if (result.error) dbFailure(result.error);
      if (!result.data) throw new RequestError(500, "IMPORT_SERVER_ERROR");
      const { data } = result;
      if (!data.can_commit || kind !== "users" || body.mode === "validate") {
        return json(200, data);
      }
      for (const row of data.rows) {
        if (row.status !== "reserved") continue;
        const step = async (name: string, id?: string) => {
          const res = await deps.step({
            p_actor: actor.data!.id, p_operation_id: data.operation_id, p_row_number: row.row_number,
            p_step: name, p_auth_id: id ?? null,
          });
          if (res.error) dbFailure(res.error);
          if (!res.data) throw new RequestError(500, "IMPORT_SERVER_ERROR");
          return res.data;
        };
        try {
          let next = await step("claim");
          if (next.status === "send") {
            if (!next.email || !next.marker) throw new RequestError(500, "IMPORT_SERVER_ERROR");
            const sent = await deps.invite(next.email, next.marker);
            if (sent.error || !sent.data) {
              next = await step("record_unknown");
            } else {
              next = await step("record_invite", sent.data.id);
            }
          }
          if (next.status === "invited") next = await step("complete");
          row.status = next.status;
        } catch (error) {
          // Do not infer that an invitation failed, retry it, or log its recipient.
          row.status = error instanceof RequestError && error.status === 403
            ? "scope_changed" : "check_or_resume";
        }
      }
      return json(200, data);
    } catch (e) {
      if (e instanceof RequestError) return json(e.status, { error: { code: e.code } });
      return json(500, { error: { code: "IMPORT_SERVER_ERROR" } });
    }
  };
}
