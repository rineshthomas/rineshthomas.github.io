import { confirmInquiry } from "./confirmation.ts";

const RECIPIENT = "contact@logicleaptechnologies.com";
const SENDER = "inquiries@forms.logicleaptechnologies.com";
const BODY_LIMIT = 24 * 1024;
const SERVICES = new Set(["Game engineering", "AI tools & automation", "Web, apps & cloud", "A bit of everything"]);
const FIELDS = new Set(["type", "idea", "timing", "name", "email", "website", "token"]);

function result(status: number, code: string, receipt?: {reference: string; confirmation: "accepted" | "unavailable"}): Response {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (status === 405) headers.set("Allow", "POST");
  if (status === 429) headers.set("Retry-After", "60");
  return Response.json({ code, ...receipt }, { status, headers });
}

// Enforce a byte limit even when a streamed request has no Content-Length.
async function readBody(request: Request): Promise<unknown> {
  if (!request.body || Number(request.headers.get("Content-Length")) > BODY_LIMIT) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(body + decoder.decode());
      bytes += value.byteLength;
      if (bytes > BODY_LIMIT) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function validEmail(value: string): boolean {
  if (value.length > 254 || /[\s\x00-\x1f\x7f]/.test(value)) return false;
  const [local, domain, extra] = value.split("@");
  if (!local || !domain || extra !== undefined || local.length > 64) return false;
  if (local.split(".").some(part => !/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+$/.test(part))) return false;
  const labels = domain.split(".");
  return labels.length >= 2 && labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

function parseInquiry(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const fields = input as Record<string, unknown>;
  if (Object.keys(fields).some(key => !FIELDS.has(key))) return null;
  const { type, idea, timing = "", name = "", email, website = "", token } = fields;
  if (typeof type !== "string" || !SERVICES.has(type) || website !== "") return null;
  if (typeof idea !== "string" || idea.trim().length < 3 || idea.length > 5000) return null;
  if (typeof name !== "string" || name.length > 100 || typeof timing !== "string" || timing.length > 250) return null;
  if (typeof email !== "string" || !validEmail(email)) return null;
  if (typeof token !== "string" || !token.trim() || token.length > 2048) return null;
  if (/[\r\n\u2028\u2029]/.test(name + timing) || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(idea + name + timing)) return null;
  return { type, idea: idea.trim().replace(/\r\n?/g, "\n"), timing: timing.trim(), name: name.trim(), email, token };
}

type Inquiry = NonNullable<ReturnType<typeof parseInquiry>>;

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function message(data: Inquiry, reference: string): EmailMessageBuilder {
  const rows = [
    ["Project", data.type],
    ["Name", data.name],
    ["Reply email", data.email],
    ["Project idea", data.idea],
    ["Timeline or constraints", data.timing],
    ["Reference", reference],
  ].filter(([, value]) => value);
  const title = "New project inquiry from the LogicLeap website";
  const text = [title, ...rows.map(([label, value]) => label + "\n" + value)].join("\n\n");
  const html = "<h2>" + title + "</h2>" + rows.map(([label, value]) =>
    "<p><strong>" + label + "</strong><br>" + escapeHtml(value).replaceAll("\n", "<br>") + "</p>"
  ).join("");
  return {
    from: { email: SENDER, name: "LogicLeap Website" },
    to: RECIPIENT,
    replyTo: data.email,
    subject: "Project inquiry - " + data.type + " [" + reference + "]",
    text,
    html,
  };
}

async function verify(token: string, secret: string, hostname: string): Promise<boolean> {
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret, response: token }),
    signal: AbortSignal.timeout(8000),
    // The deployed Workers compatibility date supports manual or follow.
    // Treat redirects as errors so a secret is never forwarded to a new URL.
    redirect: "manual",
  });
  if (!response.ok) throw new Error("Verification service unavailable");
  const check = await response.json<{ success?: boolean; hostname?: string; action?: string }>();
  return check.success === true && check.hostname === hostname && check.action === "project_inquiry";
}

export async function handleInquiry(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return result(405, "method");
  const url = new URL(request.url);
  if (url.origin !== env.ORIGIN_URL || request.headers.get("Origin") !== env.ORIGIN_URL || url.search) {
    return result(403, "origin");
  }
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return result(415, "content_type");
  }
  const data = parseInquiry(await readBody(request));
  if (!data) return result(400, "invalid");
  let stage = "limit";
  let reference: string;
  try {
    const limit = await env.INQUIRY_LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") || "unknown" });
    if (!limit.success) return result(429, "rate_limit");

    stage = "verify";
    if (!env.TURNSTILE_SECRET || !env.INQUIRY_MAIL) throw new Error("Incomplete configuration");
    if (!await verify(data.token, env.TURNSTILE_SECRET, url.hostname)) return result(403, "verification");

    stage = "send";
    reference = "LL-" + crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase();
    const receipt = await env.INQUIRY_MAIL.send(message(data, reference));
    if (!receipt.messageId) throw new Error("Missing provider receipt");
    console.log(JSON.stringify({ event: "inquiry_accepted", reference }));
  } catch (error) {
    // Provider exceptions can contain addresses. Keep only documented code names.
    const providerCode = error instanceof Error && "code" in error ? error.code : undefined;
    const code = typeof providerCode === "string" && /^E_[A-Z_]{3,64}$/.test(providerCode)
      ? providerCode : error instanceof TypeError ? "TYPE_ERROR" : "UNAVAILABLE";
    console.error(JSON.stringify({ event: "inquiry_error", stage, code }));
    return result(503, "unavailable");
  }

  // The business has accepted this inquiry. A separate receipt failure must
  // never ask the visitor to resubmit the project or duplicate the notification.
  const confirmation = await confirmInquiry(env, data.email, reference);
  return result(202, "accepted", { reference, confirmation });
}
