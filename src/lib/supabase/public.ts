import { createClient } from "@supabase/supabase-js";

function mustEnv(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new Error(`ENV do Supabase ausente (${name}).`);
  }
  return v;
}

/**
 * Cliente Supabase estritamente público (papel `anon`), sem repassar cookies
 * de sessão autenticada e sem persistir tokens.
 */
export function supabasePublic() {
  const url = mustEnv("NEXT_PUBLIC_SUPABASE_URL");
  const anon = mustEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");

  return createClient(url, anon, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
