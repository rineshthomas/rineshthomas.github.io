import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

// Exercise the actual compiled Worker with its deployed compatibility flags.
// Verification is intercepted and the mail binding runs only in Miniflare.
test("Worker verifies tokens, accepts one local inquiry and sends a matching isolated receipt", async t => {
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url)));
  const production = config.env.production;
  const origin = production.vars.ORIGIN_URL;
  const tokenLog = [];
  const outbound = [];
  const receipts = [];
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: await readFile(new URL("../work/inquiry-test/index.js", import.meta.url), "utf8"),
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    bindings: { ...production.vars, TURNSTILE_SECRET: "local-only", RESEND_API_KEY: "mock-key" },
    ratelimits: Object.fromEntries(production.ratelimits.map(({name, ...limit}) => [name, limit])),
    email: { send_email: production.send_email },
    outboundService: async req => {
      outbound.push(req.url);
      if (req.url === "https://api.resend.com/emails") {
        receipts.push({
          body:await req.json(),
          authorization:req.headers.get("Authorization"),
          key:req.headers.get("Idempotency-Key"),
        });
        return Response.json({id:"mock-receipt"});
      }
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
  assert.equal(receipts.length,0);
  const sent = await submit("valid");
  const receipt = await sent.json();
  assert.equal(sent.status,202,JSON.stringify(receipt));
  assert.match(receipt.reference,/^LL-[A-F0-9]{12}$/);
  assert.equal(receipt.confirmation, "accepted");
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].authorization,"Bearer mock-key");
  assert.equal(receipts[0].key,"inquiry/"+receipt.reference);
  assert.deepEqual(receipts[0].body.to,["person@example.com"]);
  assert(receipts[0].body.subject.includes(receipt.reference));
  assert(!JSON.stringify(receipts[0].body).includes("Local test."));
  assert.deepEqual(tokenLog,["invalid","redirect","valid"]);
});
