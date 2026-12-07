import type { Metadata } from "next";
import { supabasePublic } from "@/lib/supabase/public";
import { formatBRL } from "@/lib/raffles/money";
import { normalizePublicRaffleNumbers } from "@/lib/raffles/public-numbers";
import RaffleClient from "./raffle-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type PageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const sb = supabasePublic();

  const { data: raffle } = await sb
    .from("raffles")
    .select("title,prize_title,description,price_cents,total_numbers,status")
    .eq("slug", slug)
    .eq("status", "active")
    .maybeSingle();

  if (!raffle) {
    return {
      title: "Campanha não encontrada",
    };
  }

  const prize = raffle.prize_title?.trim() || raffle.title;
  const title = `${raffle.title} | ${prize}`;
  const description =
    raffle.description?.trim() ||
    `Escolha seus números e concorra a ${prize}. ${raffle.total_numbers} números por ${formatBRL(raffle.price_cents)} cada.`;

  return {
    title,
    description,
    openGraph: {
      type: "website",
      locale: "pt_BR",
      title,
      description,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

export default async function RifaPage({ params }: PageProps) {
  const { slug } = await params;

  const sb = supabasePublic();

  const { data: raffle, error: raffleErr } = await sb
    .from("raffles")
    .select(
      "title,description,price_cents,total_numbers,slug,status,payment_instructions,prize_title,prize_description,pix_key"
    )
    .eq("slug", slug)
    .eq("status", "active")
    .single();

  if (raffleErr || !raffle) {
    return (
      <main className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 text-center space-y-2">
          <h1 className="text-xl font-bold">Campanha não encontrada</h1>
          <p className="text-sm text-zinc-400">
            Verifique se o link da rifa está correto ou se a campanha ainda está ativa.
          </p>
        </div>
      </main>
    );
  }

  // Lê estritamente (number, status) via RPC pública sem acesso direto à tabela raffle_numbers
  const { data: numbers } = await sb.rpc("get_public_raffle_numbers", {
    p_raffle_slug: raffle.slug,
  });

  const normalizedNumbers = normalizePublicRaffleNumbers(numbers ?? []);

  return (
    <RaffleClient
      raffle={{
        title: raffle.title,
        description: raffle.description,
        slug: raffle.slug,
        priceCents: raffle.price_cents,
        totalNumbers: raffle.total_numbers,
        paymentInstructions: raffle.payment_instructions,
        prizeTitle: raffle.prize_title,
        prizeDescription: raffle.prize_description,
        pixKey: raffle.pix_key,
      }}
      numbers={normalizedNumbers}
    />
  );
}
