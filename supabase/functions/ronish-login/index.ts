import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = (Deno.env.get("RONISH_ALLOWED_ORIGINS") ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

function originIsAllowed(origin: string | null): boolean {
  if (!origin) return true;
  if (allowedOrigins.includes(origin)) return true;
  if (/^https:\/\/[a-z0-9-]+\.netlify\.app$/i.test(origin)) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.[0-9.]+|10\.[0-9.]+|172\.(1[6-9]|2[0-9]|3[01])\.[0-9.]+):5173$/i.test(origin);
}

function jsonResponse(body: unknown, status: number, origin: string | null): Response {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  });
  if (originIsAllowed(origin)) headers.set("Access-Control-Allow-Origin", origin ?? "*");
  return new Response(JSON.stringify(body), { status, headers });
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin");
  if (!originIsAllowed(origin)) return jsonResponse({ error: "Request not allowed." }, 403, null);
  if (request.method === "OPTIONS") return new Response("ok", { status: 200, headers: {
    "Access-Control-Allow-Origin": origin ?? "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  } });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405, origin);

  try {
    const body = await request.json();
    const loginId = typeof body?.loginId === "string" ? body.loginId.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(loginId) || !password || password.length > 1024) {
      return jsonResponse({ error: "User ID or password is incorrect." }, 401, origin);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    const publishableKeys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
    const serviceKey = secretKeys.default;
    const publishableKey = publishableKeys.default;
    if (!supabaseUrl || !serviceKey || !publishableKey) {
      return jsonResponse({ error: "Sign-in is temporarily unavailable." }, 503, origin);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: alias, error: aliasError } = await admin
      .from("login_aliases")
      .select("user_id")
      .eq("login_id", loginId)
      .maybeSingle();
    if (aliasError || !alias) return jsonResponse({ error: "User ID or password is incorrect." }, 401, origin);

    const { data: userResult, error: userError } = await admin.auth.admin.getUserById(alias.user_id);
    const email = userResult?.user?.email;
    if (userError || !email) return jsonResponse({ error: "User ID or password is incorrect." }, 401, origin);

    const authResponse = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: publishableKey,
        Authorization: `Bearer ${publishableKey}`,
      },
      body: JSON.stringify({ email, password }),
    });
    if (!authResponse.ok) return jsonResponse({ error: "User ID or password is incorrect." }, 401, origin);

    const session = await authResponse.json();
    if (!session.access_token || !session.refresh_token) {
      return jsonResponse({ error: "User ID or password is incorrect." }, 401, origin);
    }
    return jsonResponse({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    }, 200, origin);
  } catch {
    return jsonResponse({ error: "Sign-in is temporarily unavailable." }, 503, origin);
  }
});
