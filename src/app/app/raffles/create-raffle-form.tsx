"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { formatBRL, parseBRLToCents } from "@/lib/raffles/money";
import { CopyPublicLinkButton } from "./copy-link-button";

const QUANTITY_PRESETS = [50, 100, 500, 1000] as const;

type CreatedRaffle = {
  id: string;
  slug: string;
  title: string;
  prize_title: string;
  price_cents: number;
  total_numbers: number;
  pix_key: string;
};

function makeCreationKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `ck-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function CreateRaffleForm() {
  const router = useRouter();
  const submittingRef = useRef(false);

  const [creationKey, setCreationKey] = useState<string>(() => makeCreationKey());
  const [title, setTitle] = useState("");
  const [price, setPrice] = useState("10,00");
  const [totalNumbers, setTotalNumbers] = useState<string>("100");
  const [pixKey, setPixKey] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedRaffle | null>(null);

  function resetForNewCampaign() {
    setCreated(null);
    setTitle("");
    setPrice("10,00");
    setTotalNumbers("100");
    setDescription("");
    setError(null);
    setCreationKey(makeCreationKey());
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submittingRef.current || saving) return;

    setError(null);

    const cleanTitle = title.trim();
    const cleanPix = pixKey.trim();
    const qty = Number(totalNumbers);
    const cents = parseBRLToCents(price);

    if (cleanTitle.length < 2) {
      setError("Informe o título ou prêmio da rifa.");
      return;
    }
    if (cents <= 0) {
      setError("Informe um valor por número válido (ex.: 10,00).");
      return;
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > 10000) {
      setError("A quantidade deve ser um número inteiro entre 1 e 10.000.");
      return;
    }
    if (cleanPix.length < 3) {
      setError("Informe a chave Pix que receberá os pagamentos desta rifa.");
      return;
    }

    submittingRef.current = true;
    setSaving(true);
    try {
      const res = await fetch("/api/admin/raffles", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: cleanTitle,
          prize_title: cleanTitle,
          price_cents: cents,
          total_numbers: qty,
          pix_key: cleanPix,
          description: description.trim() || null,
          creation_key: creationKey,
        }),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setError(json?.message ?? "Não foi possível criar a rifa.");
        return;
      }

      setCreated(json.raffle);
      router.refresh();
    } catch {
      setError("Erro de conexão ao salvar a rifa.");
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  }

  if (created) {
    return (
      <section className="rounded-2xl border-2 border-emerald-500/70 bg-emerald-950/25 p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="inline-block rounded-full bg-emerald-500/15 border border-emerald-500/40 px-2.5 py-0.5 text-xs font-bold text-emerald-300">
              Campanha publicada
            </span>
            <h2 className="text-xl font-bold text-white mt-1">{created.title}</h2>
            <p className="text-sm text-zinc-300 mt-1">
              <b>{created.total_numbers}</b> números gerados (1 a {created.total_numbers}) •{" "}
              <b className="text-emerald-400">{formatBRL(created.price_cents)}</b> por número • Pix:{" "}
              <span className="font-mono text-zinc-200">{created.pix_key}</span>
            </p>
            <p className="text-xs text-zinc-400 mt-1 font-mono">
              Link público: /r/{created.slug}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <CopyPublicLinkButton
            slug={created.slug}
            className="rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-2.5 text-sm font-bold text-zinc-950 transition"
          />

          <Link
            href={`/app/raffles/${created.id}`}
            className="rounded-xl border border-emerald-500/50 bg-emerald-950/50 hover:bg-emerald-900/50 px-4 py-2.5 text-sm font-semibold text-emerald-200 transition"
          >
            Abrir painel da rifa
          </Link>

          <Link
            href={`/r/${created.slug}`}
            target="_blank"
            className="rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-4 py-2.5 text-sm text-zinc-200 transition"
          >
            Ver página pública ↗
          </Link>

          <button
            type="button"
            onClick={resetForNewCampaign}
            className="rounded-xl border border-zinc-800 bg-white/5 hover:bg-white/10 px-4 py-2.5 text-sm text-zinc-300 transition ml-auto"
          >
            + Criar outra rifa
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
      <h2 className="text-lg font-bold text-white">Criar rifa</h2>
      <p className="text-xs text-zinc-400 mt-0.5">
        Defina o prêmio, valor por número, quantidade de números e a chave Pix para recebimento.
      </p>

      {error && (
        <div role="alert" className="mt-4 rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="md:col-span-2">
          <label htmlFor="raffle-title" className="text-xs font-medium text-zinc-300">
            Título ou prêmio da rifa
          </label>
          <input
            id="raffle-title"
            name="title"
            required
            minLength={2}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950/70 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500"
            placeholder="Ex: Scooter Elétrica 0km ou iPhone 16 Pro"
          />
        </div>

        <div>
          <label htmlFor="raffle-price" className="text-xs font-medium text-zinc-300">
            Valor por número (R$)
          </label>
          <input
            id="raffle-price"
            name="price"
            required
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950/70 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500"
            placeholder="Ex: 25,00"
          />
        </div>

        <div>
          <label htmlFor="raffle-qty" className="text-xs font-medium text-zinc-300">
            Quantidade de números
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id="raffle-qty"
              name="total_numbers"
              type="number"
              min={1}
              max={10000}
              required
              value={totalNumbers}
              onChange={(e) => setTotalNumbers(e.target.value)}
              className="w-28 rounded-xl border border-zinc-700 bg-zinc-950/70 px-3 py-2.5 text-sm outline-none focus:border-emerald-500"
            />
            <div className="flex flex-wrap gap-1.5 items-center">
              {QUANTITY_PRESETS.map((preset) => {
                const active = Number(totalNumbers) === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setTotalNumbers(String(preset))}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                      active
                        ? "border-emerald-500 bg-emerald-500/20 text-emerald-300"
                        : "border-zinc-700 bg-zinc-950/50 text-zinc-300 hover:bg-zinc-800"
                    }`}
                  >
                    {preset.toLocaleString("pt-BR")}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="md:col-span-2">
          <label htmlFor="raffle-pix" className="text-xs font-medium text-zinc-300">
            Chave Pix (CPF, CNPJ, celular, e-mail ou chave aleatória)
          </label>
          <input
            id="raffle-pix"
            name="pix_key"
            required
            minLength={3}
            value={pixKey}
            onChange={(e) => setPixKey(e.target.value)}
            className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950/70 px-3.5 py-2.5 text-sm font-mono outline-none focus:border-emerald-500"
            placeholder="Ex: 14999990000 ou financeiro@suaempresa.com.br"
          />
        </div>

        <div className="md:col-span-2">
          <label htmlFor="raffle-desc" className="text-xs font-medium text-zinc-300">
            Descrição / regras opcionais
          </label>
          <textarea
            id="raffle-desc"
            name="description"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950/70 px-3.5 py-2 text-sm outline-none focus:border-emerald-500"
            placeholder="Ex: Sorteio pela Loteria Federal após a venda de todos os números."
          />
        </div>

        <div className="md:col-span-2 pt-1">
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed px-6 py-3 text-sm font-bold text-zinc-950 transition"
          >
            {saving ? "Criando rifa e gerando números..." : "Salvar e criar rifa"}
          </button>
        </div>
      </form>
    </section>
  );
}
