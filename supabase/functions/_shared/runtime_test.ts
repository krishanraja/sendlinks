// The production Storage and database wiring, against a local server that stands in for the
// platform. No database and no network beyond localhost.
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1.0.13";
import { restDb, supabaseStorage } from "./runtime.ts";
import { RolledBackError } from "./sendlinks.ts";

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function platform(handler: (req: Request, path: string) => Response | Promise<Response>) {
  const server = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen: () => {} }, (req) => {
    const path = new URL(req.url).pathname;
    if (path.startsWith("/storage/v1/object/sign/") && req.method === "POST") {
      return Response.json({ signedURL: "/object/sign/b/file.mp4?token=t" });
    }
    return handler(req, path);
  });
  return { url: `http://127.0.0.1:${server.addr.port}`, stop: () => server.shutdown() };
}

Deno.test("a transfer slower than the answer limit still arrives whole", async () => {
  const p = platform(() => {
    let n = 0;
    return new Response(new ReadableStream<Uint8Array>({
      async pull(c) {
        if (n++ === 6) return c.close();
        await pause(100);
        c.enqueue(new Uint8Array(1000));
      },
    }));
  });
  try {
    const res = await supabaseStorage(p.url, "k", 200).fetchObject("b", "file.mp4");
    assertEquals((await res.arrayBuffer()).byteLength, 6000);
  } finally {
    await p.stop();
  }
});

Deno.test("storage that never starts answering is given up on", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => release = r);
  const p = platform(async () => {
    await held;
    return new Response("late");
  });
  try {
    const e = await assertRejects(() => supabaseStorage(p.url, "k", 100).fetchObject("b", "file.mp4"));
    assertEquals((e as Error).name, "TimeoutError");
  } finally {
    release();
    await p.stop();
  }
});

Deno.test("only an answer from Postgres itself proves a call rolled back", async () => {
  let answer = () => new Response("");
  const p = platform(() => answer());
  const create = () => restDb(p.url, "k").createLink("c", {});
  try {
    answer = () => Response.json({ code: "57014", message: "canceling statement" }, { status: 500 });
    await assertRejects(create, RolledBackError);
    for (const [status, body] of [[504, "upstream timeout"], [503, '{"code":"PGRST001"}'], [500, "null"]] as const) {
      answer = () => new Response(body, { status });
      const e = await assertRejects(create, Error);
      assert(!(e instanceof RolledBackError), `${status} ${body}`);
    }
  } finally {
    await p.stop();
  }
});
