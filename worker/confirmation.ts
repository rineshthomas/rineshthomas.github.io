const SENDER = "LogicLeap Technologies <hello@receipts.logicleaptechnologies.com>";
const REPLY_TO = "contact@logicleaptechnologies.com";

// The reference is server-generated. Keep the visitor's project, name, and
// timeline out of both the confirmation and the provider's request logs.
function confirmationMessage(email: string, reference: string) {
  const heading = "We received your project inquiry.";
  const thanks = "Thank you for contacting LogicLeap Technologies. Our team will review your inquiry and reply to this email address.";
  const followUp = "Want to add something? Reply to this email and keep the reference in the subject.";
  const notice = "If you didn’t submit an inquiry, you can ignore this email.";
  return {
    from: SENDER,
    to: [email],
    reply_to: REPLY_TO,
    subject: `Your LogicLeap project inquiry [${reference}]`,
    text: [heading, thanks, `Your reference: ${reference}`, followUp, "LogicLeap Technologies", notice].join("\n\n"),
    html: `<!doctype html>
<html lang="en">
<body style="margin:0;background:#f1f5f9;color:#132539;font:16px/1.55 Arial,sans-serif">
  <div style="margin:20px auto;max-width:540px;background:white;border:1px solid #dce5ed;border-radius:14px;overflow:hidden">
    <div style="padding:18px 24px;background:#071322;color:white;font-size:21px;font-weight:bold"><span style="color:#d0f84a">&#9671;</span> LogicLeap</div>
    <div style="padding:24px">
      <h1 style="margin:0 0 16px;font-size:25px;line-height:1.25">${heading}</h1>
      <p>${thanks}</p>
      <div style="padding:14px 18px;background:#f0f6f9;border-radius:8px">
        <div style="color:#455d70;font-size:14px">Your reference</div>
        <strong style="font:700 19px/1.6 monospace;color:#10263d">${reference}</strong>
      </div>
      <p>${followUp}</p>
      <p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #dce5ed;color:#506078;font-size:13px">${notice}</p>
    </div>
  </div>
</body>
</html>`,
  };
}

async function sendReceipt(key: string, email: string, reference: string): Promise<string> {
  const body = JSON.stringify(confirmationMessage(email, reference));
  // A timeout can occur after acceptance. Reuse the exact body and key for
  // the single transient retry so a lost response cannot create two receipts.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + key,
          "Content-Type": "application/json",
          "Idempotency-Key": "inquiry/" + reference,
          "User-Agent": "LogicLeap-Inquiries/1.0"
        },
        body,
        signal: AbortSignal.timeout(3500),
        redirect: "manual",
      });
      if (response.ok) {
        const receipt = await response.json<{id?: string}>();
        return typeof receipt.id === "string" && receipt.id.trim() ? "accepted" : "no_receipt";
      }
      await response.body?.cancel();
      if (response.status < 500 || attempt === 1) return "http_" + response.status;
    } catch {
      if (attempt === 1) return "network";
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  return "network";
}

export async function confirmInquiry(
  env: Env, email: string, reference: string
): Promise<"accepted" | "unavailable"> {
  let outcome = "not_configured";
  try {
    if (env.RESEND_API_KEY) {
      // Also limit confirmations by destination across different submitters.
      // The rate-limit key is never sent to the mail provider.
      const address = new TextEncoder().encode(email.toLowerCase());
      const digest = await crypto.subtle.digest("SHA-256", address);
      const key = "receipt:" + btoa(String.fromCharCode(...new Uint8Array(digest)));
      const limit = await env.INQUIRY_LIMIT.limit({ key });
      outcome = limit.success ? await sendReceipt(env.RESEND_API_KEY, email, reference) : "rate_limited";
    }
  } catch {
    outcome = "unavailable";
  }
  console.log(JSON.stringify({event: "inquiry_confirmation", reference, outcome}));
  return outcome === "accepted" ? "accepted" : "unavailable";
}
