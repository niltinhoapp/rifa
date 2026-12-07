import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { registerAction } from "./actions";

type RegisterPageProps = {
  searchParams: Promise<{ e?: string; ok?: string }> | { e?: string; ok?: string };
};

export default async function RegisterPage({ searchParams }: RegisterPageProps) {
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser();
  if (data.user) {
    redirect("/app");
  }

  const params = await searchParams;
  const error = params?.e;
  const createdPendingConfirm = params?.ok === "1";

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
        <h1 className="text-2xl font-bold">Criar conta de organizador</h1>
        <p className="text-sm text-zinc-400 mt-1">
          Cadastre sua organização para criar e gerenciar suas próprias rifas.
        </p>

        {error && (
          <div role="alert" className="mt-4 rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">
            {error}
          </div>
        )}

        {createdPendingConfirm ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-emerald-700 bg-emerald-950/40 p-4 text-sm text-emerald-200">
              Conta criada com sucesso! Verifique seu e-mail para confirmar o acesso e depois entre no painel.
            </div>
            <Link
              href="/app/login"
              className="block w-full rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-3 text-center text-sm font-bold text-zinc-950 transition"
            >
              Ir para o login
            </Link>
          </div>
        ) : (
          <form action={registerAction} className="mt-5 space-y-4">
            <div>
              <label htmlFor="workspace_name" className="block text-sm text-zinc-300">
                Nome da organização / loja
              </label>
              <input
                id="workspace_name"
                name="workspace_name"
                type="text"
                required
                minLength={2}
                className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-3 text-sm text-white outline-none focus:border-emerald-500"
                placeholder="Ex: Rifas do João"
              />
            </div>

            <div>
              <label htmlFor="email" className="block text-sm text-zinc-300">E-mail</label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-3 text-sm text-white outline-none focus:border-emerald-500"
                placeholder="voce@empresa.com"
              />
            </div>

            <div>
              <label htmlFor="password" className="block text-sm text-zinc-300">Senha (mín. 6 caracteres)</label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={6}
                className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-3 text-sm text-white outline-none focus:border-emerald-500"
                placeholder="••••••••"
              />
            </div>

            <button
              type="submit"
              className="w-full rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-3 text-sm font-bold text-zinc-950 transition"
            >
              Criar conta e acessar painel
            </button>
          </form>
        )}

        <div className="mt-5 pt-4 border-t border-zinc-800 text-center text-sm">
          <Link className="text-zinc-300 hover:text-white hover:underline" href="/app/login">
            Já tem conta? Entrar no painel
          </Link>
        </div>
      </div>
    </main>
  );
}
