// End to end through the HTTP handlers against a real Postgres built by tests/run-local.sh.
// Storage is faked: uploads land in the stub storage.objects table so create_link can see them,
// and their bytes are kept in memory so downloads can be streamed back.
import { assert, assertEquals, assertMatch } from "jsr:@std/assert@1.0.13";
import postgres from "npm:postgres@3.4.5";
import { type Db, makeApiHandler, makeOpenHandler, RolledBackError, type Storage } from "./sendlinks.ts";
import { pgDb } from "./pg_db_test_only.ts";

const dbUrl = Deno.env.get("SENDLINKS_TEST_DB_URL");
const BASE = "https://x.supabase.co/functions/v1";

Deno.test({
  name: "sendlinks http",
  ignore: !dbUrl,
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const sql = postgres(dbUrl!, { max: 1 });
    const removed: string[] = [];
    let storageDown = false;
    const objects = new Map<string, Uint8Array<ArrayBuffer>>([
      ["content-library/guides/ai-readiness.pdf", new TextEncoder().encode("%PDF-1.7 guide")],
    ]);
    const storage: Storage = {
      fetchObject(b, p, range) {
        if (storageDown) return Promise.reject(new Error("storage unavailable"));
        const bytes = objects.get(`${b}/${p}`);
        if (!bytes) return Promise.resolve(new Response("missing", { status: 404 }));
        const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null;
        if (!m) return Promise.resolve(new Response(bytes.slice(), { headers: { "content-length": String(bytes.length) } }));
        // Storage's own range answer: a 206 with Content-Range, as S3 and Supabase Storage give.
        const n = bytes.length;
        const start = m[1] === "" ? n - Number(m[2]) : Number(m[1]);
        const end = m[1] === "" || m[2] === "" ? n - 1 : Math.min(Number(m[2]), n - 1);
        const piece = bytes.slice(start, end + 1);
        return Promise.resolve(new Response(piece, {
          status: 206,
          headers: { "content-length": String(piece.length), "content-range": `bytes ${start}-${end}/${n}` },
        }));
      },
      async upload(b, p, bytes, ct) {
        objects.set(`${b}/${p}`, new Uint8Array(bytes));
        await sql`insert into storage.objects (bucket_id, name, metadata)
                  values (${b}, ${p}, ${sql.json({ size: bytes.length, mimetype: ct })})`;
      },
      remove: (b, p) => (removed.push(`${b}/${p}`), Promise.resolve()),
    };
    const pending: Promise<unknown>[] = [];
    const db = pgDb(dbUrl!);
    const deps = { db, storage, publicBase: `${BASE}/sendlinks-open`, waitUntil: (p: Promise<unknown>) => void pending.push(p) };
    const settled = () => Promise.all(pending.splice(0));
    const status = async (id: string) =>
      await (await api(new Request(`${BASE}/sendlinks-api/links/${id}`, { headers: auth }))).json();
    const api = makeApiHandler(deps);
    const open = makeOpenHandler(deps);
    const [{ token: bearer }] = await sql`select sendlinks.mint_client('http-test', array['mindmake']) as token`;
    const auth = { authorization: `Bearer ${bearer}` };
    const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
      api(new Request(`${BASE}/sendlinks-api${path}`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(body),
      }));
    const visit = (url: string, init: RequestInit = {}) =>
      open(new Request(url, { ...init, headers: { "user-agent": "Mozilla/5.0 (Macintosh)", "x-forwarded-for": "203.0.113.9", ...(init.headers ?? {}) } }));

    await t.step("rejects a missing or wrong bearer", async () => {
      assertEquals((await post("/links", {}, {})).status, 401);
      assertEquals((await post("/links", {}, { authorization: "Bearer sl_nope" })).status, 401);
    });

    let urlLink = "";
    let urlLinkId = "";
    await t.step("creates a url link and redirects a browser to it", async () => {
      const res = await post("/links", {
        venture: "mindmake", kind: "url", title: "Workshop deck",
        url: "https://example.com/deck", ref: "deck-1",
      });
      assertEquals(res.status, 201);
      const body = await res.json();
      assert(!("token" in body), "raw token only travels inside url");
      assertMatch(body.url, /^https:\/\/x\.supabase\.co\/functions\/v1\/sendlinks-open\/[A-Za-z0-9_-]{43}$/);
      urlLink = body.url;
      urlLinkId = body.link_id;
      const go = await visit(urlLink);
      assertEquals(go.status, 302);
      assertEquals(go.headers.get("location"), "https://example.com/deck");
      assertEquals(go.headers.get("cache-control"), "no-store");
      assertEquals(go.headers.get("referrer-policy"), "no-referrer");
    });

    await t.step("unfurlers see the title and spend nothing", async () => {
      const res = await visit(urlLink, { headers: { "user-agent": "Slackbot-LinkExpanding 1.0" } });
      assertEquals(res.status, 200);
      assertMatch(await res.text(), /^Workshop deck\n/);
      const head = await visit(urlLink, { method: "HEAD" });
      assertEquals(head.status, 200);
      const status = await (await api(new Request(`${BASE}/sendlinks-api/links/${urlLinkId}`, { headers: auth }))).json();
      assertEquals(status.views, 1);
      assertEquals(status.events.filter((e: { kind: string }) => e.kind === "previewed").length, 2);
    });

    await t.step("duplicate ref is 409, reissue is 200 with a fresh url", async () => {
      const dup = await post("/links", { venture: "mindmake", kind: "url", title: "x", url: "https://a.b", ref: "deck-1" });
      assertEquals(dup.status, 409);
      await dup.body?.cancel();
      const re = await post("/links", { venture: "mindmake", kind: "url", title: "x", url: "https://a.b", ref: "deck-1", on_duplicate: "reissue" });
      assertEquals(re.status, 200);
      const body = await re.json();
      assert(body.url !== urlLink);
      assertEquals((await visit(urlLink)).status, 404);
      urlLink = body.url;
    });

    await t.step("uploads a file, streams it back inline, and writes a download receipt", async () => {
      const form = new FormData();
      form.append("meta", JSON.stringify({ venture: "mindmake", title: "Proposal", max_views: 1 }));
      form.append("file", new File([new Uint8Array([1, 2, 3])], "Mindmake proposal (v2).pdf", { type: "application/pdf" }));
      const res = await api(new Request(`${BASE}/sendlinks-api/links`, { method: "POST", headers: auth, body: form }));
      assertEquals(res.status, 201);
      const { url, link_id } = await res.json();
      const go = await visit(url);
      assertEquals(go.status, 200);
      assertEquals(go.headers.get("content-type"), "application/pdf");
      assertEquals(go.headers.get("content-disposition"), 'inline; filename="Mindmake proposal (v2).pdf"');
      assertEquals(go.headers.get("content-security-policy"), null, "pdf viewers refuse a sandbox");
      assertEquals([...new Uint8Array(await go.arrayBuffer())], [1, 2, 3]);
      await settled();
      const s = await status(link_id);
      assertEquals([s.receipts.opened, s.receipts.downloaded, s.receipts.downloads], [true, true, 1]);
      assertEquals(s.events[0].kind, "downloaded");
      const again = await visit(url);
      assertEquals(again.status, 410);
      assertMatch(await again.text(), /maximum number of times/);
    });

    await t.step("removes the upload when the link is refused", async () => {
      const form = new FormData();
      form.append("meta", JSON.stringify({ venture: "pulse", title: "Not mine" }));
      form.append("file", new File(["hello"], "a.txt", { type: "text/plain" }));
      const res = await api(new Request(`${BASE}/sendlinks-api/links`, { method: "POST", headers: auth, body: form }));
      assertEquals(res.status, 400);
      assertEquals((await res.json()).error, "venture_not_allowed");
      assertEquals(removed.length, 1);
      assertMatch(removed[0], /^sendlinks\/pulse\//);
    });

    await t.step("removes the upload when creating the link rolls back, keeps it when the outcome is unknown", async () => {
      const attempt = async (error: Error) => {
        const failing = makeApiHandler({ ...deps, db: { ...db, createLink: () => Promise.reject(error) } });
        const form = new FormData();
        form.append("meta", JSON.stringify({ venture: "mindmake", title: "Lost" }));
        form.append("file", new File(["x"], "lost.pdf", { type: "application/pdf" }));
        const before = new Set(objects.keys());
        const gone = removed.length;
        let thrown: unknown;
        await failing(new Request(`${BASE}/sendlinks-api/links`, { method: "POST", headers: auth, body: form }))
          .catch((e) => thrown = e);
        assertEquals(thrown, error);
        const uploaded = [...objects.keys()].filter((k) => !before.has(k));
        assertEquals(uploaded.length, 1);
        return { uploaded, removed: removed.slice(gone) };
      };
      const rolledBack = await attempt(new RolledBackError("rpc create_link answered 500"));
      assertEquals(rolledBack.removed, rolledBack.uploaded);
      const unknown = await attempt(new DOMException("timed out", "TimeoutError"));
      assertEquals(unknown.removed, []);
    });

    await t.step("password links answer POST with JSON", async () => {
      const res = await post("/links", { venture: "mindmake", kind: "text", title: "Wifi", text: "pa55", password: "open sesame" });
      const { url } = await res.json();
      const get = await visit(url);
      assertEquals(get.status, 401);
      assertMatch(await get.text(), /needs a password/);
      const wrong = await visit(url, { method: "POST", body: JSON.stringify({ password: "x" }) });
      assertEquals(wrong.status, 403);
      await wrong.body?.cancel();
      const right = await visit(url, { method: "POST", body: JSON.stringify({ password: "open sesame" }) });
      assertEquals(right.status, 200);
      const body = await right.json();
      assertEquals([body.kind, body.text, body.views], ["text", "pa55", 1]);
    });

    await t.step("text links render as plain text", async () => {
      const res = await post("/links", { venture: "mindmake", kind: "text", title: "Code", message: "For the workshop", text: "ABC-123" });
      const go = await visit((await res.json()).url);
      assertEquals(go.headers.get("content-type"), "text/plain; charset=utf-8");
      assertEquals(await go.text(), "Code\n\nFor the workshop\n\nABC-123\n");
    });

    await t.step("revoke, then the link is gone", async () => {
      const r = await post(`/links/${urlLinkId}/revoke`, { reason: "wrong recipient" });
      assertEquals(r.status, 200);
      await r.body?.cancel();
      assertEquals((await visit(urlLink)).status, 410);
    });

    await t.step("malformed tokens and ids never reach the database", async () => {
      assertEquals((await visit(`${BASE}/sendlinks-open/short`)).status, 404);
      const r = await api(new Request(`${BASE}/sendlinks-api/links/not-a-uuid`, { headers: auth }));
      assertEquals(r.status, 404);
      await r.body?.cancel();
      const bad = await api(new Request(`${BASE}/sendlinks-api/links`, { method: "POST", headers: auth, body: "[1]" }));
      assertEquals(bad.status, 400);
      await bad.body?.cancel();
    });

    await t.step("idn urls are stored in redirectable form", async () => {
      const res = await post("/links", { venture: "mindmake", kind: "url", title: "x", url: "https://例え.jp/パス", max_views: 1 });
      assertEquals(res.status, 201);
      const go = await visit((await res.json()).url);
      assertEquals(go.status, 302);
      assertEquals(go.headers.get("location"), "https://xn--r8jz45g.jp/%E3%83%91%E3%82%B9");
    });

    await t.step("a storage failure refunds the view", async () => {
      const res = await post("/links", {
        venture: "mindmake", kind: "file", title: "Guide", bucket: "content-library",
        path: "guides/ai-readiness.pdf", max_views: 1,
      });
      const { url, link_id } = await res.json();
      storageDown = true;
      const fail = await visit(url);
      assertEquals(fail.status, 503);
      await fail.body?.cancel();
      storageDown = false;
      const ok = await visit(url);
      assertEquals(ok.status, 200);
      assertEquals(await ok.text(), "%PDF-1.7 guide");
      await settled();
      const s = await status(link_id);
      assertEquals([s.views, s.state, s.receipts.downloads], [1, "exhausted", 1]);
    });

    await t.step("phones named like bots are browsers, real unfurlers are not", async () => {
      const res = await post("/links", { venture: "mindmake", kind: "text", title: "T", text: "body" });
      const { url } = await res.json();
      const cubot = "Mozilla/5.0 (Linux; Android 10; CUBOT_X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
      assertMatch(await (await visit(url, { headers: { "user-agent": cubot } })).text(), /body/);
      for (const ua of ["Googlebot/2.1 (+http://www.google.com/bot.html)", "LinkedInBot/1.0", "WhatsApp/2.23", "facebookexternalhit/1.1", "curl/8.4.0", "SomeNewBot/3.1"]) {
        const r = await visit(url, { headers: { "user-agent": ua } });
        assertEquals(await r.text(), "T\nOpen this link in a browser to view it.\n", ua);
      }
    });

    await t.step("concurrent creates with one ref: one wins, the other is a duplicate", async () => {
      const body = { venture: "mindmake", kind: "url", title: "x", url: "https://a.b", ref: "race-1" };
      const [{ id: clientId }] = await sql`select id from sendlinks.clients where name = 'http-test'`;
      let second: Promise<Response> | null = null;
      await sql.begin(async (tx) => {
        await tx`select sendlinks.create_link(${clientId}::uuid, ${tx.json(body)})`;
        second = post("/links", body); // blocks on the unique index until this commits
        await new Promise((r) => setTimeout(r, 200));
      });
      const res = await second!;
      assertEquals(res.status, 409);
      assertEquals((await res.json()).error, "duplicate_ref");
    });

    await t.step("an upload sent as a reissue is not orphaned", async () => {
      const form = () => {
        const f = new FormData();
        f.append("meta", JSON.stringify({ venture: "mindmake", title: "Pack", ref: "pack-1", on_duplicate: "reissue" }));
        f.append("file", new File(["zip"], "pack.zip", { type: "application/zip" }));
        return f;
      };
      const send = () => api(new Request(`${BASE}/sendlinks-api/links`, { method: "POST", headers: auth, body: form() }));
      assertEquals((await send()).status, 201);
      const before = removed.length;
      const again = await send();
      assertEquals(again.status, 200);
      await again.body?.cancel();
      assertEquals(removed.length, before + 1);
    });

    await t.step("a download cut off mid-file is an open without a download receipt", async () => {
      const res = await post("/links", { venture: "mindmake", kind: "file", title: "Guide", bucket: "content-library", path: "guides/ai-readiness.pdf" });
      const { url, link_id } = await res.json();
      const go = await visit(url);
      const reader = go.body!.getReader();
      await reader.read();
      await reader.cancel("tab closed");
      await settled();
      const s = await status(link_id);
      assertEquals([s.receipts.opened, s.receipts.downloaded], [true, false]);
      assertEquals(s.events[0].kind, "download_incomplete");
    });

    await t.step("a video plays in pieces: the first piece spends a view, later ones for the next 30 minutes, from any address or player", async () => {
      const video = new Uint8Array(4096).map((_, i) => i % 251);
      const form = new FormData();
      form.append("meta", JSON.stringify({ venture: "mindmake", title: "Cut", max_views: 3 }));
      form.append("file", new File([video], "cut.mp4", { type: "video/mp4" }));
      const { url, link_id } = await (await api(new Request(`${BASE}/sendlinks-api/links`, { method: "POST", headers: auth, body: form }))).json();
      const phone = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", "x-forwarded-for": "198.51.100.7" };

      const first = await visit(url, { headers: { ...phone, range: "bytes=0-99" } });
      assertEquals(first.status, 206);
      assertEquals(first.headers.get("accept-ranges"), "bytes");
      assertEquals(first.headers.get("content-range"), "bytes 0-99/4096");
      assertEquals(first.headers.get("content-disposition"), 'inline; filename="cut.mp4"');
      assertEquals((await first.arrayBuffer()).byteLength, 100);
      await settled();
      let s = await status(link_id);
      assertEquals([s.views, s.receipts.downloaded], [1, false]);

      const seek = await visit(url, { headers: { ...phone, range: "bytes=2048-" } });
      assertEquals(seek.status, 206);
      assertEquals(seek.headers.get("content-range"), "bytes 2048-4095/4096");
      assertEquals(new Uint8Array(await seek.arrayBuffer()), video.slice(2048));
      await settled();
      const again = await visit(url, { headers: { ...phone, range: "bytes=4000-" } });
      await again.arrayBuffer();
      await settled();
      s = await status(link_id);
      assertEquals([s.views, s.receipts.downloads], [1, 1]);

      // The phone's player comes back from a new address and, on iPhone, as AppleCoreMedia.
      const otherIp = await visit(url, { headers: { ...phone, "x-forwarded-for": "2001:db8::7", range: "bytes=2048-" } });
      assertEquals(otherIp.status, 206);
      await otherIp.body?.cancel();
      const coreMedia = await visit(url, { headers: { "user-agent": "AppleCoreMedia/1.0.0.22A3354 (iPhone; U; CPU OS 18_0 like Mac OS X; en_us)", "x-forwarded-for": "198.51.100.8", range: "bytes=1024-" } });
      assertEquals(coreMedia.status, 206);
      assertEquals(coreMedia.headers.get("content-range"), "bytes 1024-4095/4096");
      await coreMedia.body?.cancel();
      s = await status(link_id);
      assertEquals(s.views, 1);

      // A link nobody has opened gives out no piece past the start.
      const form2 = new FormData();
      form2.append("meta", JSON.stringify({ venture: "mindmake", title: "Unopened" }));
      form2.append("file", new File([video], "unopened.mp4", { type: "video/mp4" }));
      const fresh = await (await api(new Request(`${BASE}/sendlinks-api/links`, { method: "POST", headers: auth, body: form2 }))).json();
      const cold = await visit(fresh.url, { headers: { ...phone, range: "bytes=2048-" } });
      assertEquals(cold.status, 403);
      await cold.body?.cancel();
    });

    await t.step("the last viewer a limit allows can play the video through, and nobody can open it again", async () => {
      const video = new Uint8Array(4096).map((_, i) => i % 251);
      const form = new FormData();
      form.append("meta", JSON.stringify({ venture: "mindmake", title: "Last", max_views: 2 }));
      form.append("file", new File([video], "last.mp4", { type: "video/mp4" }));
      const { url, link_id } = await (await api(new Request(`${BASE}/sendlinks-api/links`, { method: "POST", headers: auth, body: form }))).json();
      for (let i = 0; i < 2; i++) await (await visit(url, { headers: { range: "bytes=0-99" } })).arrayBuffer();
      assertEquals((await status(link_id)).state, "exhausted");
      const rest = await visit(url, { headers: { range: "bytes=100-" } });
      assertEquals(rest.status, 206);
      assertEquals(new Uint8Array(await rest.arrayBuffer()), video.slice(100));
      await settled();
      const s = await status(link_id);
      assertEquals([s.views, s.receipts.downloads], [2, 1]);
      const third = await visit(url, { headers: { range: "bytes=0-99" } });
      assertEquals(third.status, 410);
      await third.body?.cancel();
    });

    await t.step("a read-once file ignores ranges: whole file, one spend, then gone", async () => {
      const form = new FormData();
      form.append("meta", JSON.stringify({ venture: "mindmake", title: "Once", max_views: 1 }));
      form.append("file", new File([new Uint8Array(1000)], "once.mp4", { type: "video/mp4" }));
      const { url, link_id } = await (await api(new Request(`${BASE}/sendlinks-api/links`, { method: "POST", headers: auth, body: form }))).json();
      const go = await visit(url, { headers: { range: "bytes=0-99" } });
      assertEquals(go.status, 200);
      assertEquals(go.headers.get("accept-ranges"), null);
      assertEquals((await go.arrayBuffer()).byteLength, 1000);
      await settled();
      const more = await visit(url, { headers: { range: "bytes=100-" } });
      assertEquals(more.status, 410);
      await more.body?.cancel();
      const s = await status(link_id);
      assertEquals([s.views, s.receipts.downloads], [1, 1]);
    });

    await t.step("a malformed or multi-part range is served as the whole file", async () => {
      const res = await post("/links", { venture: "mindmake", kind: "file", title: "Guide", bucket: "content-library", path: "guides/ai-readiness.pdf" });
      const { url } = await res.json();
      for (const range of ["bytes=0-9,20-29", "lines=1-2", "bytes=9-3"]) {
        const go = await visit(url, { headers: { range } });
        assertEquals(go.status, 200);
        assertEquals(new TextDecoder().decode(await go.arrayBuffer()), "%PDF-1.7 guide");
      }
      await settled();
    });

    await t.step("non-inline files download as attachments inside a sandbox", async () => {
      const form = new FormData();
      form.append("meta", JSON.stringify({ venture: "mindmake", title: "Page" }));
      form.append("file", new File(["<script>alert(1)</script>"], "x.html", { type: "text/html" }));
      const { url } = await (await api(new Request(`${BASE}/sendlinks-api/links`, { method: "POST", headers: auth, body: form }))).json();
      const go = await visit(url);
      assertEquals(go.headers.get("content-disposition"), 'attachment; filename="x.html"');
      assertMatch(go.headers.get("content-security-policy")!, /^sandbox/);
      await go.body?.cancel();
      await settled();
    });

    await t.step("video and audio play without a sandbox, so the browser's player can fetch them", async () => {
      // A sandboxed document has origin 'null'; Chrome's video page then fetches the file
      // cross-origin and blocks it (the 2026-11-14 Android failure).
      for (const [name, type] of [["clip.mp4", "video/mp4"], ["talk.mp3", "audio/mpeg"]]) {
        const form = new FormData();
        form.append("meta", JSON.stringify({ venture: "mindmake", title: name }));
        form.append("file", new File([new Uint8Array(64)], name, { type }));
        const { url } = await (await api(new Request(`${BASE}/sendlinks-api/links`, { method: "POST", headers: auth, body: form }))).json();
        const go = await visit(url);
        const csp = go.headers.get("content-security-policy")!;
        assert(!/sandbox/.test(csp), `${type} must not be sandboxed: ${csp}`);
        assertMatch(csp, /default-src 'none'/);
        assertEquals(go.headers.get("x-content-type-options"), "nosniff");
        assertEquals(go.headers.get("content-disposition"), `inline; filename="${name}"`);
        await go.body?.cancel();
        await settled();
      }
    });

    await t.step("the recipient page reads a card without spending, and can POST from its own site", async () => {
      const form = new FormData();
      form.append("meta", JSON.stringify({ venture: "mindmake", title: "Card clip", max_views: 1 }));
      form.append("file", new File([new Uint8Array(32)], "card.mp4", { type: "video/mp4" }));
      const { url, link_id } = await (await api(new Request(`${BASE}/sendlinks-api/links`, { method: "POST", headers: auth, body: form }))).json();
      const page = { origin: "https://mindmake.co" };
      const card = await visit(`${url}/meta`, { headers: page });
      assertEquals(card.status, 200);
      assertEquals(card.headers.get("access-control-allow-origin"), "*");
      assertEquals(card.headers.get("cache-control"), "no-store");
      const c = await card.json();
      assertEquals([c.ok, c.state, c.title, c.kind, c.content_type, c.bytes, c.max_views], [true, "active", "Card clip", "file", "video/mp4", 32, 1]);
      assert(!("path" in c) && !("bucket" in c), "no storage location in the card");
      assertEquals((await status(link_id)).views, 0);

      const pre = await visit(url, { method: "OPTIONS", headers: { ...page, "access-control-request-method": "POST", "access-control-request-headers": "content-type" } });
      assertEquals(pre.status, 204);
      assertEquals(pre.headers.get("access-control-allow-origin"), "*");
      assertMatch(pre.headers.get("access-control-allow-methods")!, /POST/);
      assertMatch(pre.headers.get("access-control-allow-headers")!, /content-type/i);
      await pre.body?.cancel();

      const gone = await visit(`${url.slice(0, -3)}zzz/meta`, { headers: page });
      assertEquals(gone.status, 404);
      assertEquals(gone.headers.get("access-control-allow-origin"), "*");
      assertEquals((await gone.json()).reason, "not_found");

      const t2 = await (await post("/links", { venture: "mindmake", kind: "text", title: "Note", text: "hello" })).json();
      const read = await visit(t2.url, { method: "POST", headers: { ...page, "content-type": "application/json" }, body: "{}" });
      assertEquals(read.headers.get("access-control-allow-origin"), "*");
      assertEquals((await read.json()).text, "hello");
    });

    await t.step("list links with receipts, filtered", async () => {
      await post("/links", { venture: "mindmake", kind: "url", title: "Proposal for Acme", url: "https://a.b/p", recipient_email: "Jo@Acme.com", purpose: "proposal" });
      const all = await (await api(new Request(`${BASE}/sendlinks-api/links?purpose=proposal`, { headers: auth }))).json();
      assertEquals(all.links.length, 1);
      assertEquals([all.links[0].recipient_email, all.links[0].receipts.opened], ["jo@acme.com", false]);
      const opened = await (await api(new Request(`${BASE}/sendlinks-api/links?opened=true&limit=500`, { headers: auth }))).json();
      assert(opened.links.length > 0 && opened.links.every((l: { receipts: { opened: boolean } }) => l.receipts.opened));
      const bad = await api(new Request(`${BASE}/sendlinks-api/links?since=not-a-date`, { headers: auth }));
      assertEquals(bad.status, 400);
      await bad.body?.cancel();
    });

    await t.step("receipts are pushed to the caller's webhook", async () => {
      const put = (body: unknown) => api(new Request(`${BASE}/sendlinks-api/webhook`, { method: "PUT", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body) }));
      const weak = await put({ url: "https://hooks.example/n8n", secret: "short" });
      assertEquals(weak.status, 400);
      await weak.body?.cancel();
      const okPut = await put({ url: "https://hooks.example/n8n", secret: "a-long-enough-secret" });
      assertEquals(okPut.status, 200);
      await okPut.body?.cancel();
      const res = await post("/links", { venture: "mindmake", kind: "text", title: "Hello", text: "hi", recipient_email: "sam@example.com", ref: "hook-1" });
      const { url, link_id } = await res.json();
      await (await visit(url)).text();
      await (await visit(url, { headers: { "user-agent": "Slackbot 1.0" } })).text();
      const calls = await sql`select url, body, headers from net.http_requests where body->>'link_id' = ${link_id} order by id`;
      assertEquals(calls.length, 1, "previews and creates are not receipts");
      assertEquals(calls[0].url, "https://hooks.example/n8n");
      assertEquals(calls[0].headers["X-SendLinks-Secret"], "a-long-enough-secret");
      assertEquals([calls[0].body.event, calls[0].body.ref, calls[0].body.receipts.opened], ["opened", "hook-1", true]);
      const del = await api(new Request(`${BASE}/sendlinks-api/webhook`, { method: "DELETE", headers: auth }));
      assertEquals(del.status, 200);
      await del.body?.cancel();
    });

    await t.step("POST /links/{id}/sent starts the link's life at the send, first call wins", async () => {
      const made = await (await post("/links", {
        venture: "mindmake", kind: "url", title: "Mark me", url: "https://example.com/m", expires_in_hours: 24,
      })).json();
      await sql`update sendlinks.links set created_at = now() - interval '20 hours',
                expires_at = now() + interval '4 hours' where id = ${made.link_id}::uuid`;
      const first = await post(`/links/${made.link_id}/sent`, { message_id: "msg-1" });
      assertEquals(first.status, 200);
      const a = await first.json();
      assertEquals(a.first, true);
      const hoursLeft = (Date.parse(a.expires_at) - Date.now()) / 3_600_000;
      assert(hoursLeft > 23.9 && hoursLeft <= 24, `24 hours from the send, got ${hoursLeft}`);
      const again = await (await post(`/links/${made.link_id}/sent`, {})).json();
      assertEquals(again.first, false);
      assertEquals(again.sent_at, a.sent_at);
      assertEquals(again.expires_at, a.expires_at);
      assertEquals((await status(made.link_id)).sent_at, a.sent_at);
      const notMine = await post(`/links/00000000-0000-4000-8000-000000000000/sent`, {});
      assertEquals(notMine.status, 404);
      await notMine.body?.cancel();
      await post(`/links/${made.link_id}/revoke`, {}).then((r) => r.body?.cancel());
      const dead = await (await post("/links", { venture: "mindmake", kind: "url", title: "Gone", url: "https://a.b" })).json();
      await post(`/links/${dead.link_id}/revoke`, {}).then((r) => r.body?.cancel());
      const refused = await post(`/links/${dead.link_id}/sent`, {});
      assertEquals(refused.status, 409);
      assertEquals((await refused.json()).error, "link_inactive");
      const wrongVerb = await api(new Request(`${BASE}/sendlinks-api/links/${dead.link_id}/sent`, { headers: auth }));
      assertEquals(wrongVerb.status, 405);
      await wrongVerb.body?.cancel();
    });

    await t.step("ip is stored only as a per-link hash", async () => {
      const rows = await sql`select e.ip_sha256 from sendlinks.events e
        join sendlinks.links l on l.id = e.link_id
        join sendlinks.clients c on c.id = l.client_id
        where c.name = 'http-test' and e.ip_sha256 is not null`;
      assert(rows.length > 0);
      assert(rows.every((r) => /^[0-9a-f]{64}$/.test(r.ip_sha256)));
      assertEquals((await sql`select count(*)::int as n from sendlinks.events where ip_sha256 like '%203.0.113%'`)[0].n, 0);
    });

    await db.end();
    await sql.end();
  },
});

Deno.test("a receipt that does not land is written to the log, and the recipient keeps the file", async () => {
  const logged: unknown[][] = [];
  const error = console.error;
  console.error = (...args: unknown[]) => void logged.push(args);
  try {
    const pending: Promise<unknown>[] = [];
    const open = makeOpenHandler({
      db: {
        openLink: () => Promise.resolve({ ok: true, kind: "file", link_id: "link-1", bucket: "b", path: "p", file_name: "a.pdf", content_type: "application/pdf" }),
        recordDownload: () => Promise.reject(new Error("database away")),
      } as unknown as Db,
      storage: { fetchObject: () => Promise.resolve(new Response("the file")) } as unknown as Storage,
      publicBase: BASE,
      waitUntil: (p) => void pending.push(p),
    });
    const res = await open(new Request(`${BASE}/sendlinks-open/${"A".repeat(43)}`));
    assertEquals([res.status, await res.text()], [200, "the file"]);
    await Promise.all(pending);
  } finally {
    console.error = error;
  }
  assertEquals(logged, [["sendlinks receipt write failed", "link-1", "database away"]]);
});
