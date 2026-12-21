// Production wiring. The SQL functions are reached over HTTPS through PostgREST, using the
// public.sendlinks_* wrappers that only the service role may execute. The edge runtime's
// direct Postgres connections hung on about one request in three (live canary, 2026-10-22),
// so nothing here holds a database connection. Storage goes through the same service role.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { type Db, type Deps, type Json, RolledBackError, type Storage } from "./sendlinks.ts";

const RPC_TIMEOUT_MS = 10_000;
// How long Storage may take to start answering. The body is not timed: a 25 MB file on a slow
// phone takes minutes, and cutting it off loses a read-once link its only view.
const STORAGE_ANSWER_MS = 30_000;

// PostgREST passes a Postgres error on with its five character SQLSTATE. That answer proves the
// transaction rolled back; a timeout, a gateway error or a lost connection proves nothing.
function sqlState(body: string): string | null {
  try {
    const code = (JSON.parse(body) as Json)?.code;
    return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : null;
  } catch {
    return null;
  }
}

export function restDb(supabaseUrl: string, serviceKey: string): Db {
  const rpc = async <T>(fn: string, args: Json): Promise<T> => {
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/sendlinks_${fn}`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
    });
    const body = await res.text();
    if (!res.ok) {
      const message = `rpc ${fn} answered ${res.status}: ${body.slice(0, 200)}`;
      throw sqlState(body) ? new RolledBackError(message) : new Error(message);
    }
    return (body ? JSON.parse(body) : null) as T;
  };
  return {
    authenticate: (bearer) => rpc("authenticate", { p_bearer: bearer }),
    createLink: (clientId, body) => rpc("create_link", { p_client_id: clientId, p: body }),
    linkStatus: (clientId, linkId) => rpc("link_status", { p_client_id: clientId, p_link_id: linkId }),
    listLinks: (clientId, f) => rpc("list_links", { p_client_id: clientId, f }),
    revokeLink: (clientId, linkId, reason) =>
      rpc("revoke_link", { p_client_id: clientId, p_link_id: linkId, p_reason: reason }),
    markSent: (clientId, linkId, body) =>
      rpc("mark_sent", { p_client_id: clientId, p_link_id: linkId, p: body }),
    setReceiptWebhook: (clientId, url, secret) =>
      rpc("set_receipt_webhook", { p_client_id: clientId, p_url: url, p_secret: secret }),
    openLink: (token, password, ipSha256, userAgent, consume) =>
      rpc("open_link", {
        p_token: token, p_password: password, p_ip_sha256: ipSha256, p_user_agent: userAgent, p_consume: consume,
      }),
    refundView: async (linkId, detail) => {
      await rpc("refund_view", { p_link_id: linkId, p_detail: detail });
    },
    recordDownload: async (linkId, bytes, complete, ipSha256, userAgent) => {
      await rpc("record_download", {
        p_link_id: linkId, p_bytes: bytes, p_complete: complete, p_ip_sha256: ipSha256, p_user_agent: userAgent,
      });
    },
    linkMeta: (token, ipSha256, userAgent) =>
      rpc("link_meta", { p_token: token, p_ip_sha256: ipSha256, p_user_agent: userAgent }),
    continueLink: (token, ipSha256, userAgent) =>
      rpc("continue_link", { p_token: token, p_ip_sha256: ipSha256, p_user_agent: userAgent }),
    recordRangeDownload: async (linkId, bytes, ipSha256, userAgent) => {
      await rpc("record_range_download", {
        p_link_id: linkId, p_bytes: bytes, p_ip_sha256: ipSha256, p_user_agent: userAgent,
      });
    },
  };
}

export function supabaseStorage(url: string, serviceKey: string, answerMs = STORAGE_ANSWER_MS): Storage {
  const sb = createClient(url, serviceKey, { auth: { persistSession: false } });
  return {
    async fetchObject(bucket, path, range) {
      const { data, error } = await sb.storage.from(bucket).createSignedUrl(path, 60);
      if (error || !data) throw new Error(`signed url failed: ${error?.message}`);
      const wait = new AbortController();
      const timer = setTimeout(
        () => wait.abort(new DOMException("storage did not answer in time", "TimeoutError")),
        answerMs,
      );
      try {
        return await fetch(data.signedUrl, { headers: range ? { Range: range } : {}, signal: wait.signal });
      } finally {
        clearTimeout(timer);
      }
    },
    async upload(bucket, path, bytes, contentType) {
      const { error } = await sb.storage.from(bucket).upload(path, bytes, { contentType, upsert: false });
      if (error) throw new Error(`upload failed: ${error.message}`);
    },
    async remove(bucket, path) {
      await sb.storage.from(bucket).remove([path]);
    },
  };
}

export function depsFromEnv(): Deps {
  const env = (k: string) => {
    const v = Deno.env.get(k);
    if (!v) throw new Error(`missing env ${k}`);
    return v;
  };
  const supabaseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  return {
    db: restDb(supabaseUrl, serviceKey),
    storage: supabaseStorage(supabaseUrl, serviceKey),
    publicBase: (Deno.env.get("SENDLINKS_PUBLIC_BASE") ?? `${supabaseUrl}/functions/v1/sendlinks-open`).replace(/\/$/, ""),
    waitUntil: runtime ? (p) => runtime.waitUntil(p) : undefined,
  };
}
