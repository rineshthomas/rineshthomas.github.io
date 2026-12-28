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
  const env = {
    ORIGIN_URL: origin,
    TURNSTILE_SECRET: "test-secret",
    INQUIRY_LIMIT: { limit: async ({key}) => ({success: key === "192.0.2.3"}) },
    INQUIRY_MAIL: { send: async message => {
      messages.push(message);
      return { messageId: "local-receipt" };
    }},
  };
  const verification = { success: true, hostname: new URL(origin).hostname, action: "project_inquiry" };
  const verify = t.mock.method(globalThis, "fetch", async () => Response.json(verification));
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
  return { env, post, events, verify, messages, verification };
}

test("only an accepted verified inquiry goes to the business, with safe reply routing", async t => {
  const { post, verify, messages, events } = setup(t);
  const response = await post();
  assert.equal(response.status, 202);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const {reference, code} = await response.json();
  assert.equal(code, "accepted");
  assert.match(reference, /^LL-[A-F0-9]{12}$/);
  assert.equal(verify.mock.callCount(), 1);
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
  for (const x of [attempt.email,attempt.name,attempt.token,attempt.idea,"test-secret"]) {
    assert(!events.join("").includes(x));
  }
});

test("no delivery is acknowledged until the provider accepts it", async t => {
  const { env,post } = setup(t);
  const receipt = Promise.withResolvers();
  const started = Promise.withResolvers();
  env.INQUIRY_MAIL.send = () => {started.resolve(); return receipt.promise;};
  let complete = false;
  const pending = post().then(r => {complete = true; return r;});
  await started.promise;
  assert.equal(complete, false);
  receipt.resolve({messageId: "local"});
  assert.equal((await pending).status, 202);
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
  const {post, verification, verify, messages}=setup(t);
  for(const change of [{success:false},{"error-codes":["timeout-or-duplicate"],success:false},
    {hostname:"invalid.example"},{action:"wrong"},{}]) {
    verify.mock.mockImplementationOnce(async()=>Response.json(Object.keys(change).length?{...verification,...change}:{}));
    assert.equal((await post()).status,403);
  }
  assert.equal(messages.length,0);
});

test("service failures retain privacy and are never labelled success", async t => {
  const {env, post, verify, messages, events} = setup(t);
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
});
