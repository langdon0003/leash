// nexxo-fp: c701a4cb
// Sends the sign-in code. Resend when RESEND_API_KEY is set; in dev without a key the code
// is printed to the server console; in production without a key we refuse (503).
export type SendResult = "sent" | "logged" | "unavailable" | "failed";

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY) || process.env.NODE_ENV !== "production";
}

export async function sendOtpEmail(to: string, code: string): Promise<SendResult> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (process.env.NODE_ENV === "production") return "unavailable";
    console.log(`\n[leash] DEV MODE (no RESEND_API_KEY): sign-in code for ${to} is ${code}\n`);
    return "logged";
  }
  const { Resend } = await import("resend");
  const resend = new Resend(key);
  const text = [
    `Your Leash sign-in code: ${code}`,
    `Mã đăng nhập Leash của bạn: ${code}`,
    "",
    "It expires in 10 minutes. If you did not ask for it, ignore this email.",
    "Mã hết hạn sau 10 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.",
  ].join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;max-width:420px;margin:auto;padding:24px">
<p style="margin:0 0 8px">Your Leash sign-in code<br><span style="color:#666">Mã đăng nhập Leash của bạn</span></p>
<p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:16px 0">${code}</p>
<p style="color:#666;font-size:13px">Expires in 10 minutes. If you did not ask for it, ignore this email.<br>Mã hết hạn sau 10 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.</p>
</div>`;
  const { error } = await resend.emails.send({
    from: process.env.EMAIL_FROM ?? "Leash <onboarding@resend.dev>",
    to,
    subject: `Leash sign-in code: ${code}`,
    text,
    html,
  });
  if (error) {
    console.error("[leash] Resend error:", error.name, error.message);
    return "failed";
  }
  return "sent";
}
