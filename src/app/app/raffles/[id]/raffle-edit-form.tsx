"use client";

import { useState } from "react";
import { formatBRL, parseBRLToCents } from "@/lib/raffles/money";

type Raffle = {
  id: string;
  title: string | null;
  description: string | null;
  slug: string | null;
  status: string | null;
  total_numbers: number | null;
  price_cents: number | null;
  draw_date: string | null;
  payment_mode: string | null;
  payment_instructions: string | null;
  prize_title: string | null;
  pix_key: string | null;
  reserve_unit: string | null;
  reserve_value: number | null;
};

function isoToDateInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function dateInputToIso(dateStr: string) {
  if (!dateStr) return null;
  return new Date(`${dateStr}T00:00:00.000Z`).toISOString();
}

export default function RaffleEditForm({ raffle }: { raffle: Raffle }) {
  const [title, setTitle] = useState(raffle.title ?? "");
  const [prizeTitle, setPrizeTitle] = useState(raffle.prize_title ?? raffle.title ?? "");
  const [description, setDescription] = useState(raffle.description ?? "");
  const [pixKey, setPixKey] = useState(raffle.pix_key ?? "");
  const [priceInput, setPriceInput] = useState(
    ((raffle.price_cents ?? 1000) / 100).toFixed(2).replace(".", ",")
  );
  const [drawDate, setDrawDate] = useState(isoToDateInput(raffle.draw_date));
  const [paymentInstructions, setPaymentInstructions] = useState(raffle.payment_instructions ?? "");

  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setMsg(null);

    try {
      const cleanTitle = title.trim() || prizeTitle.trim();
      const cleanPrize = prizeTitle.trim() || cleanTitle;
      const cleanPix = pixKey.trim();
      const cents = parseBRLToCents(priceInput);

      if (cleanTitle.length < 2) {
        setMsg("Informe o título ou prêmio da campanha.");
        return;
      }
      if (cents <= 0) {
        setMsg("Informe um valor por número maior que zero.");
        return;
      }
      if (cleanPix.length < 3) {
        setMsg("Informe uma chave Pix válida.");
        return;
      }

      const payload = {
        title: cleanTitle,
        prize_title: cleanPrize,
        description: description.trim() || null,
        pix_key: cleanPix,
        price_cents: cents,
        draw_date: dateInputToIso(drawDate),
        payment_mode: "pix_manual",
        payment_instructions: paymentInstructions.trim() || null,
        reserve_unit: raffle.reserve_unit ?? "hours",
        reserve_value: raffle.reserve_value ?? 24,
      };

      const res = await fetch(`/api/admin/raffles/${raffle.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setMsg(data?.message ?? "Falha ao salvar alterações");
        return;
      }

      setMsg("Configurações da rifa salvas com sucesso ✅");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-zinc-100">Dados da Campanha e Pix</h2>
          <div className="text-xs text-zinc-400 mt-0.5">
            Grade fixa: <b>{raffle.total_numbers}</b> números • Preço atual:{" "}
            <b className="text-emerald-400">{formatBRL(parseBRLToCents(priceInput) || (raffle.price_cents ?? 0))}</b>
          </div>
        </div>

        <button
          onClick={save}
          disabled={saving}
          className="rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-2 text-xs font-bold text-zinc-950 disabled:opacity-60 transition"
        >
          {saving ? "Salvando..." : "Salvar alterações"}
        </button>
      </div>

      {msg && (
        <div className="mt-3 text-xs rounded-xl border border-zinc-800 bg-zinc-950/40 p-3">
          {msg}
        </div>
      )}

      <div className="mt-4 grid sm:grid-cols-2 gap-4">
        <div>
          <label className="text-xs text-zinc-400">Título da campanha</label>
          <input
            className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ex: Campanha Oficial"
          />
        </div>

        <div>
          <label className="text-xs text-zinc-400">Prêmio</label>
          <input
            className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            value={prizeTitle}
            onChange={(e) => setPrizeTitle(e.target.value)}
            placeholder="Ex: Scooter Elétrica 0km"
          />
        </div>

        <div>
          <label className="text-xs text-zinc-400">Chave Pix desta rifa</label>
          <input
            className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-sm font-mono outline-none focus:border-emerald-500"
            value={pixKey}
            onChange={(e) => setPixKey(e.target.value)}
            placeholder="CPF, CNPJ, telefone, e-mail ou aleatória"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-zinc-400">Valor por número (R$)</label>
            <input
              className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-sm outline-none focus:border-emerald-500"
              value={priceInput}
              onChange={(e) => setPriceInput(e.target.value)}
            />
          </div>

          <div>
            <label className="text-xs text-zinc-400">Data do sorteio (opcional)</label>
            <input
              type="date"
              className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-sm outline-none focus:border-emerald-500"
              value={drawDate}
              onChange={(e) => setDrawDate(e.target.value)}
            />
          </div>
        </div>

        <div>
          <label className="text-xs text-zinc-400">Descrição / regras (opcional)</label>
          <textarea
            rows={2}
            className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Informações exibidas na página pública"
          />
        </div>

        <div>
          <label className="text-xs text-zinc-400">Instruções extras do Pix (opcional)</label>
          <textarea
            rows={2}
            className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            value={paymentInstructions}
            onChange={(e) => setPaymentInstructions(e.target.value)}
            placeholder="Ex: Titular: Empresa X • Banco Y"
          />
        </div>
      </div>
    </div>
  );
}
