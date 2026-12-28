import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

// Exercise the actual compiled Worker with its deployed compatibility flags.
// Verification is intercepted and the mail binding runs only in Miniflare.
test("Worker runtime verifies tokens, blocks redirects, and accepts one local email", async t => {
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url)));
  const production = config.env.production;
  const origin = production.vars.ORIGIN_URL;
  const tokenLog = [];
  const outbound = [];
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: await readFile(new URL("../work/inquiry-test/index.js", import.meta.url), "utf8"),
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    bindings: { ...production.vars, TURNSTILE_SECRET: "local-only" },
    ratelimits: Object.fromEntries(production.ratelimits.map(({name, ...limit}) => [name, limit])),
    email: { send_email: production.send_email },
    outboundService: async req => {
      outbound.push(req.url);
      if (req.url !== "https://challenges.cloudflare.com/turnstile/v0/siteverify") return new Response("unexpected", {status: 500});
      const fields = new URLSearchParams(await req.text());
      assert.equal(fields.get("secret"), "local-only");
      assert.deepEqual([...fields.keys()].sort(), ["response", "secret"]);
      const token = fields.get("response");
      tokenLog.push(token);
      if (token === "redirect") return Response.redirect("https://invalid.example/never-follow", 307);
      return Response.json({ success: token === "valid", action: "project_inquiry", hostname: new URL(origin).hostname });
    }
  }));
  t.after(() => mf.dispose());
  const endpoint = origin + "/api/project-inquiries";
  const submit = token => mf.dispatchFetch(endpoint, {
    method:"POST",
    headers:{Origin:origin, "Content-Type":"application/json"},
    body: JSON.stringify({type:"Game engineering",idea:"Local test.",email:"person@example.com",token})
  });

  assert.equal((await mf.dispatchFetch(endpoint)).status,405);
  assert.equal((await submit("invalid")).status,403);
  assert.deepEqual(tokenLog,["invalid"]);
  assert.equal((await submit("redirect")).status,503);
  assert.equal(outbound.length,2);
  const sent = await submit("valid");
  const receipt = await sent.json();
  assert.equal(sent.status,202,JSON.stringify(receipt));
  assert.match(receipt.reference,/^LL-[A-F0-9]{12}$/);
  assert.deepEqual(tokenLog,["invalid","redirect","valid"]);
});
