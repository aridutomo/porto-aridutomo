import nodemailer from "nodemailer";

// Form kontak: verifikasi reCAPTCHA v3 di server, lalu kirim email lewat SMTP.
// Env (runtime, lihat .env.example): RECAPTCHA_SECRET_KEY, SMTP_HOST, SMTP_PORT,
// SMTP_USER, SMTP_PASS, CONTACT_TO, RECAPTCHA_MIN_SCORE (opsional, default 0.5).

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LIMITS = { name: 100, email: 200, subject: 200, message: 5000 };
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 5;
const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) {
    for (const [k, v] of hits) {
      if (v.every((t) => now - t >= RATE_WINDOW_MS)) hits.delete(k);
    }
  }
  return recent.length > RATE_MAX;
}

function fail(status: number, error: string) {
  return Response.json({ success: false, error }, { status });
}

async function verifyRecaptcha(token: string, ip: string): Promise<boolean> {
  const secret = process.env.RECAPTCHA_SECRET_KEY;
  if (!secret) return false;
  const res = await fetch("https://www.google.com/recaptcha/api/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret, response: token, remoteip: ip }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json()) as {
    success: boolean;
    score?: number;
    action?: string;
  };
  const minScore = Number(process.env.RECAPTCHA_MIN_SCORE ?? "0.5");
  return (
    data.success === true &&
    data.action === "contact" &&
    typeof data.score === "number" &&
    data.score >= minScore
  );
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function POST(req: Request) {
  const ip =
    req.headers.get("cf-connecting-ip") ??
    req.headers.get("x-real-ip") ??
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown";

  if (rateLimited(ip)) return fail(429, "rate_limited");

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail(400, "invalid_body");
  }

  // Honeypot: field tersembunyi yang hanya diisi bot.
  if (typeof body.website === "string" && body.website !== "") {
    return Response.json({ success: true });
  }

  const field = (k: keyof typeof LIMITS) =>
    typeof body[k] === "string" ? (body[k] as string).trim() : "";
  const name = field("name");
  const email = field("email");
  const subject = field("subject");
  const message = field("message");
  const token = typeof body.token === "string" ? body.token : "";

  if (!name || !email || !subject || !message || !token) {
    return fail(400, "missing_fields");
  }
  if (
    name.length > LIMITS.name ||
    email.length > LIMITS.email ||
    subject.length > LIMITS.subject ||
    message.length > LIMITS.message
  ) {
    return fail(400, "too_long");
  }
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
    return fail(400, "invalid_email");
  }

  try {
    if (!(await verifyRecaptcha(token, ip))) return fail(403, "captcha_failed");
  } catch (err) {
    console.error("[contact] recaptcha verify error:", err);
    return fail(502, "captcha_unavailable");
  }

  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, CONTACT_TO } = process.env;
  if (!SMTP_USER || !SMTP_PASS) {
    console.error("[contact] SMTP_USER / SMTP_PASS belum diset");
    return fail(500, "not_configured");
  }
  const port = Number(SMTP_PORT ?? "465");
  const transporter = nodemailer.createTransport({
    host: SMTP_HOST ?? "smtp.gmail.com",
    port,
    secure: port === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });

  const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ");
  try {
    await transporter.sendMail({
      from: { name: `Portfolio: ${oneLine(name)}`, address: SMTP_USER },
      to: CONTACT_TO || SMTP_USER,
      replyTo: { name: oneLine(name), address: email },
      subject: `[Portfolio] ${oneLine(subject)}`,
      text: `Nama: ${name}\nEmail: ${email}\nIP: ${ip}\n\n${message}`,
      html: `<p><b>Nama:</b> ${escapeHtml(name)}<br><b>Email:</b> ${escapeHtml(
        email
      )}<br><b>IP:</b> ${escapeHtml(ip)}</p><p style="white-space:pre-wrap">${escapeHtml(
        message
      )}</p>`,
    });
  } catch (err) {
    console.error("[contact] sendMail error:", err);
    return fail(502, "send_failed");
  }

  return Response.json({ success: true });
}
