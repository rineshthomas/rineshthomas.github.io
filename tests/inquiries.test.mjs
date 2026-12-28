import { test } from "node:test";
import assert from "node:assert/strict";
import { handleInquiry } from "../worker/inquiries.ts";

const origin = "https://logicleaptechnologies.com";
const path = "/api/project-inquiries";
const attempt = {
  type: "AI tools & automation",
  idea: "Line one\r\nReview <img src=x> & café 🚀",
  timing: "Q2",
  name: "Test <team>",
  email: "person+project@example.com",
  token: "sample-token",
  website: "",
};

function setup(t) {
  const messages = [];
  const events = [];
  const confirmations = [];
  const limitKeys = [];
  const env = {
    ORIGIN_URL: origin,
    TURNSTILE_SECRET: "test-secret",
    RESEND_API_KEY: "local-receipt-only",
    INQUIRY_LIMIT: { limit: async ({key}) => {
      limitKeys.push(key);
      return {success: key === "192.0.2.3" || key.startsWith("receipt:")};
    }},
    INQUIRY_MAIL: { send: async message => {
      messages.push(message);
      return { messageId: "local-receipt" };
    }},
  };
  const verification = { success: true, hostname: new URL(origin).hostname, action: "project_inquiry" };
  const provider = t.mock.fn(async () => Response.json({id: "test-confirmation-id"}));
  const verify = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://challenges.cloudflare.com/turnstile/v0/siteverify") return Response.json(verification);
    assert.equal(url, "https://api.resend.com/emails");
    confirmations.push({url, options});
    return provider();
  });
  t.mock.method(console, "log", value => events.push(value));
  t.mock.method(console, "error", value => events.push(value));
  const post = (data = attempt, options = {}) => {
    const { headers, url = origin + path, method = "POST" } = options;
    const body = typeof data === "string" ? data : JSON.stringify(data);
    return handleInquiry(new Request(url, {
      method, headers: { "Content-Type": "application/json", Origin: origin, "CF-Connecting-IP": "192.0.2.3", ...headers },
      body: method === "POST" ? body : undefined,
    }), env);
  };
  return { env, post, events, verify, messages, verification, provider, confirmations, limitKeys };
}

test("only an accepted verified inquiry goes to the business, with safe reply routing", async t => {
  const { post, verify, messages, events, confirmations, limitKeys } = setup(t);
  const response = await post();
  assert.equal(response.status, 202);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const {reference, code, confirmation} = await response.json();
  assert.equal(code, "accepted");
  assert.equal(confirmation, "accepted");
  assert.match(reference, /^LL-[A-F0-9]{12}$/);
  assert.equal(verify.mock.callCount(), 2);
  const [url, options] = verify.mock.calls[0].arguments;
  assert.equal(url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
  assert.deepEqual(Object.fromEntries(options.body), { secret: "test-secret", response: attempt.token });
  assert.equal(messages.length, 1);
  const [mail] = messages;
  assert.equal(mail.from.email, "inquiries@forms.logicleaptechnologies.com");
  assert.equal(mail.to, "contact@logicleaptechnologies.com");
  assert.equal(mail.replyTo, attempt.email);
  assert.equal(mail.subject, "Project inquiry - AI tools & automation [" + reference + "]");
  assert.match(mail.text, /Line one\nReview <img src=x> & café 🚀/);
  assert.match(mail.html, /Review &lt;img src=x&gt; &amp; café 🚀/);
  assert(!mail.html.includes("<img") && !mail.html.includes("<team>"));
  assert.equal(confirmations.length, 1);
  const delivery = confirmations[0].options;
  assert.equal(delivery.method, "POST");
  assert.equal(delivery.redirect, "manual");
  assert.equal(delivery.headers.Authorization, "Bearer local-receipt-only");
  assert.equal(delivery.headers["Idempotency-Key"], "inquiry/" + reference);
  const reply = JSON.parse(delivery.body);
  assert.deepEqual(Object.keys(reply).sort(), ["from","html","reply_to","subject","text","to"]);
  assert.deepEqual(reply.to, [attempt.email]);
  assert.equal(reply.from, "LogicLeap Technologies <hello@receipts.logicleaptechnologies.com>");
  assert.equal(reply.reply_to, "contact@logicleaptechnologies.com");
  for (const value of [reply.text,reply.html,reply.subject]) assert(value.includes(reference));
  for (const text of [attempt.type,attempt.name,attempt.timing,"Review",attempt.token,attempt.email]) {
    assert(![reply.text,reply.html,reply.subject].some(value => value.includes(text)));
  }
  assert.match(limitKeys[1],/^receipt:/);
  assert(!limitKeys.join("").includes(attempt.email));
  for (const x of [attempt.email,attempt.name,attempt.token,attempt.idea,"test-secret","local-receipt-only"]) {
    assert(!events.join("").includes(x));
  }
});

test("no delivery is acknowledged until the provider accepts it", async t => {
  const { env,post,confirmations } = setup(t);
  const receipt = Promise.withResolvers();
  const started = Promise.withResolvers();
  env.INQUIRY_MAIL.send = () => {started.resolve(); return receipt.promise;};
  let complete = false;
  const pending = post().then(r => {complete = true; return r;});
  await started.promise;
  assert.equal(complete, false);
  assert.equal(confirmations.length, 0);
  receipt.resolve({messageId: "local"});
  assert.equal((await pending).status, 202);
  assert.equal(confirmations.length, 1);
});

test("rejects invalid fields, injection, honeypot and attempts to change delivery headers", async t => {
  const {post, verify, messages} = setup(t);
  for (const invalid of [
    {name: "N\nCc: second@example.com"}, {timing: "x\rtest"},
    {email: "x@example.com\r\nBcc: victim@example.com"}, {email: ""}, {email: "x@example"},
    {email: ".x@a.org"}, {email: "two@example.org,other@example.org"}, {email:"a@foo..biz"},
    {website: "filled"}, {idea:"   "}, {idea:"AB"}, {idea:"tool\u0000xyz"}, {idea:"x".repeat(5001)},
    {timing: "x".repeat(251)}, {name:"x".repeat(101)}, {type:"Other"}, {type:0}, {name:[]},
    {token: " "}, {token:"x".repeat(2049)}, {to: "somebody@example.com"}, {from: attempt.email},
    {cc: attempt.email}, {bcc: attempt.email}, {subject:"New subject"}, {replyTo: attempt.email},
  ]) assert.equal((await post({...attempt,...invalid})).status,400);
  for (const raw of ["null","[]","{","x".repeat(25 * 1024)]) assert.equal((await post(raw)).status,400);
  assert.equal((await post(attempt,{headers:{"Content-Length":"50000"}})).status,400);
  assert.equal(verify.mock.callCount(),0);
  assert.equal(messages.length,0);
});

test("rejects unrelated requests and throttles without invoking site verification", async t => {
  const {post, verify, messages} = setup(t);
  assert.equal((await post(attempt,{method:"GET"})).status,405);
  assert.equal((await post(attempt,{method:"OPTIONS"})).headers.get("Allow"),"POST");
  assert.equal((await post(attempt,{headers:{Origin:"https://elsewhere.invalid"}})).status,403);
  assert.equal((await post(attempt,{url:origin+path+"?idea=query"})).status,403);
  assert.equal((await post(attempt,{headers:{"Content-Type":"text/plain"}})).status,415);
  const denied=await post(attempt,{headers:{"CF-Connecting-IP":"192.0.2.1"}});
  assert.equal(denied.status,429);
  assert.equal(denied.headers.get("Retry-After"),"60");
  assert.equal(verify.mock.callCount(),0);
  assert.equal(messages.length,0);
});

test("wrong hostname, action, expired or replayed Turnstile tokens cannot send", async t => {
  const {post, verification, verify, messages, confirmations}=setup(t);
  for(const change of [{success:false},{"error-codes":["timeout-or-duplicate"],success:false},
    {hostname:"invalid.example"},{action:"wrong"},{}]) {
    verify.mock.mockImplementationOnce(async()=>Response.json(Object.keys(change).length?{...verification,...change}:{}));
    assert.equal((await post()).status,403);
  }
  assert.equal(messages.length,0);
  assert.equal(confirmations.length,0);
});

test("service failures retain privacy and are never labelled success", async t => {
  const {env, post, verify, messages, events, confirmations} = setup(t);
  verify.mock.mockImplementationOnce(async()=>new Response("offline",{status:502}));
  assert.equal((await post()).status,503);
  verify.mock.mockImplementationOnce(async()=>{throw new Error("verify failed");});
  assert.equal((await post()).status,503);
  assert.equal(messages.length,0);
  env.INQUIRY_MAIL.send = async () => {throw Error("E_DAILY_LIMIT_EXCEEDED " + attempt.email);};
  const failed=await post();
  assert.equal(failed.status,503);
  assert.deepEqual(await failed.json(),{code:"unavailable"});
  env.INQUIRY_MAIL.send = async () => ({});
  assert.equal((await post()).status,503);
  env.TURNSTILE_SECRET = "";
  assert.equal((await post()).status,503);
  assert(!events.join("").includes(attempt.email));
  assert(!events.join("").includes("inquiry_accepted"));
  assert.equal(confirmations.length,0);
});

test("only the generated reference and delivery address vary between visitor receipts", async t => {
  const { post, confirmations } = setup(t);
  await post();
  await post({...attempt, name:"Other", idea:"https://example.com", timing:"tomorrow", type:"Game engineering",email:"another@example.org"});
  const normalized = confirmations.map(({options}) => {
    const body = JSON.parse(options.body.replaceAll(/LL-[A-F0-9]{12}/g, "REF"));
    delete body.to;
    return body;
  });
  assert.equal(confirmations.length,2);
  assert.deepEqual(normalized[0],normalized[1]);
  assert.notEqual(confirmations[0].options.headers["Idempotency-Key"],confirmations[1].options.headers["Idempotency-Key"]);
});

test("retrying a lost provider response reuses one key and never resends the business email", async t => {
  const { post, provider, confirmations, messages } = setup(t);
  provider.mock.mockImplementationOnce(async()=>{throw new Error("timeout");});
  const response = await post();
  assert.equal((await response.json()).confirmation, "accepted");
  assert.equal(messages.length,1);
  assert.equal(confirmations.length,2);
  const [a,b] = confirmations.map(row=>row.options);
  assert.equal(a.headers["Idempotency-Key"], b.headers["Idempotency-Key"]);
  assert.equal(a.body,b.body);
});

test("receipt service failures never undo an accepted inquiry or disclose provider responses", async t => {
  const {post,provider,events,messages}=setup(t);
  for(const status of [403, 429, 307, 200, 503]) {
    provider.mock.mockImplementation(async()=>Response.json({reason:attempt.email},{status}));
    const before=provider.mock.callCount();
    const response=await post();
    const receipt=await response.json();
    assert.equal(response.status,202);
    assert.equal(receipt.code,"accepted");
    assert.equal(receipt.confirmation,"unavailable");
    assert.match(receipt.reference,/^LL-[A-F0-9]{12}$/);
    assert.equal(provider.mock.callCount()-before,status===503?2:1);
    assert(!JSON.stringify(receipt).includes(attempt.email));
  }
  assert.equal(messages.length,5);
  assert(!events.join("").includes(attempt.email));
});

test("recipient throttling or a missing key prevents automated replies without dropping projects", async t => {
  const {env,post,confirmations,messages}=setup(t);
  env.INQUIRY_LIMIT.limit=async ({key})=>({success:!key.startsWith("receipt:")});
  assert.equal((await (await post()).json()).confirmation,"unavailable");
  env.INQUIRY_LIMIT.limit=async()=>({success:true});
  env.RESEND_API_KEY="";
  assert.equal((await (await post()).json()).confirmation,"unavailable");
  assert.equal(confirmations.length,0);
  assert.equal(messages.length,2);
});
