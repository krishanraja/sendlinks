// The page a recipient lands on (web/recipient/index.html), run without a browser: its own script
// against a stand-in for the few page features it uses. It proves what the page asks for and when.
// It cannot see the layout, and it cannot play a video.
import { assert, assertEquals } from "jsr:@std/assert@1.0.13";

const html = await Deno.readTextFile(new URL("../web/recipient/index.html", import.meta.url));
const script = html.slice(html.lastIndexOf("<script>") + 8, html.lastIndexOf("</script>"));
const TOKEN = "A".repeat(43);
const OPEN = `https://open.example/${TOKEN}`;

type Handler = (e: { preventDefault(): void }) => unknown;

class El {
  hidden = false;
  disabled = false;
  value = "";
  src = "";
  textContent = "";
  innerHTML = "";
  children: El[] = [];
  handlers: Record<string, Handler> = {};
  classList = { remove() {} };
  constructor(readonly tag: string, readonly dataset: { state?: string } = {}) {}
  setAttribute() {}
  insertAdjacentHTML() {}
  scrollIntoView() {}
  replaceChildren(...kids: El[]) { this.children = kids; }
  addEventListener(name: string, fn: Handler) { this.handlers[name] = fn; }
  fire(name: string) { return this.handlers[name]?.({ preventDefault() {} }); }
}

/** Loads the page for a link and records every request it makes and any place it sends the browser. */
async function load(card: Record<string, unknown>, opened: () => Response = () => Response.json({ ok: true })) {
  const asked: string[] = [];
  const byId = new Map([...html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"/g)].map((m) => [m[2], new El(m[1])]));
  const states = [...html.matchAll(/<\w+[^>]*data-state="(\w+)"/g)].map((m) => new El("div", { state: m[1] }));
  const document = {
    title: "",
    getElementById: (id: string) => byId.get(id) ?? null,
    querySelectorAll: () => states,
    createElement: (tag: string) => new El(tag),
  };
  const location = { pathname: `/l/${TOKEN}`, search: "", href: "" };
  const fetch = (url: string, init: { method?: string } = {}) => {
    asked.push(`${init.method ?? "GET"} ${url}`);
    return Promise.resolve(url.endsWith("/meta") ? Response.json(card) : opened());
  };
  new Function("window", "document", "location", "fetch", script)({ SENDLINKS_OPEN_BASE: "https://open.example" }, document, location, fetch);
  await new Promise((r) => setTimeout(r, 20));
  const el = (id: string) => byId.get(id)!;
  return { asked, location, el, shown: () => states.filter((s) => !s.hidden).map((s) => s.dataset.state) };
}

const card = (over: Record<string, unknown>) => ({
  ok: true, state: "active", kind: "file", title: "Clip", content_type: "video/mp4", bytes: 32,
  has_password: false, expires_at: "2027-01-01T00:00:00Z", ...over,
});

Deno.test("loading the page asks for the card and nothing else, whatever the link holds", async () => {
  for (const c of [
    card({}), card({ content_type: "application/pdf" }), card({ content_type: "application/zip" }),
    card({ kind: "url", content_type: null }), card({ kind: "text", content_type: null }), card({ has_password: true }),
  ]) {
    const p = await load(c);
    assertEquals(p.asked, [`GET ${OPEN}/meta`]);
    assertEquals([p.location.href, p.el("stage").children.length], ["", 0]);
    assertEquals(p.shown(), [c.has_password ? "password" : "ready"]);
  }
});

Deno.test("the click plays a video in the page and sends every other file or address to the link", async () => {
  const video = await load(card({}));
  await video.el("go").fire("click");
  assertEquals([video.el("stage").children[0].tag, video.el("stage").children[0].src, video.location.href], ["video", OPEN, ""]);
  for (const c of [card({ content_type: "application/pdf" }), card({ kind: "url", content_type: null })]) {
    const p = await load(c);
    await p.el("go").fire("click");
    assertEquals(p.location.href, OPEN);
  }
});

Deno.test("a note opens once on the click, and stays in the page", async () => {
  const p = await load(card({ kind: "text", content_type: null }), () => Response.json({ ok: true, kind: "text", text: "hello" }));
  await p.el("go").fire("click");
  assertEquals(p.asked, [`GET ${OPEN}/meta`, `POST ${OPEN}`]);
  assertEquals([p.el("stage").children[0].textContent, p.location.href], ["hello", ""]);
});

Deno.test("a wrong password can be tried again, and a closed link says why", async () => {
  const locked = await load(card({ has_password: true }), () => Response.json({ ok: false, reason: "bad_password" }, { status: 403 }));
  locked.el("pw").value = "guess";
  await locked.el("pwform").fire("submit");
  assertEquals([locked.shown(), locked.el("pwerr").hidden, locked.el("pwgo").disabled], [["password"], false, false]);
  for (const [reason, words] of [["expired", "closed"], ["revoked", "withdrawn"], ["exhausted", "as many times"], ["not_found", "does not exist"]]) {
    const p = await load({ ok: false, reason });
    assertEquals(p.shown(), ["gone"]);
    assert(p.el("gonenote").textContent.includes(words), reason);
  }
});
