import type { NextRequest } from "next/server";

import { safeNext } from "@/lib/safe-next";
import { supabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";

/**
 * To another page of this site, by its path alone. The full address would be the one the web server listens on, and in a container that
 * is 0.0.0.0:3000, which no browser can open.
 */
function redirectTo(path: string): Response {
  return new Response(null, { status: 307, headers: { Location: path } });
}

// Supabase redirects here after GitHub sign-in and after email confirmation.
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNext(searchParams.get("next"));

  if (supabaseConfigured && code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return redirectTo(next);
  }
  return redirectTo("/login?error=auth");
}
