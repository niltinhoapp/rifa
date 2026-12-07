import Link from "next/link";

export default function Home() {
  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-6">
      <div className="w-full max-w-3xl rounded-3xl border border-zinc-800 bg-zinc-900/60 p-8">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-3xl font-bold">Plataforma de Rifas</h1>
            <p className="text-zinc-400 mt-2">
              Crie suas campanhas, receba via Pix direto na sua conta e gerencie reservas no seu painel.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href="/app/register"
              className="rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-2.5 text-sm font-bold text-zinc-950 transition"
            >
              Criar conta
            </Link>
            <Link
              href="/app/login"
              className="rounded-xl border border-zinc-700 bg-white/10 px-4 py-2.5 text-sm font-semibold hover:bg-white/15 transition"
            >
              Entrar no painel
            </Link>
          </div>
        </div>

        <div className="mt-8 grid sm:grid-cols-3 gap-3 text-sm">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/30 p-4">
            <div className="font-semibold text-emerald-400">1. Crie sua campanha</div>
            <div className="text-zinc-400 mt-1">
              Defina o prêmio, valor por número, quantidade (50, 100, 500, 1.000) e sua chave Pix.
            </div>
          </div>
          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/30 p-4">
            <div className="font-semibold text-emerald-400">2. Compartilhe o link</div>
            <div className="text-zinc-400 mt-1">
              Cada rifa gera um link público exclusivo para escolha e reserva dos números.
            </div>
          </div>
          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/30 p-4">
            <div className="font-semibold text-emerald-400">3. Confirme o Pix</div>
            <div className="text-zinc-400 mt-1">
              Confira o pagamento recebido e confirme o pedido com um clique no painel privado.
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
