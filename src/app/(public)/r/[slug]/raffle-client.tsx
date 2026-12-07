"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatBRL, padRaffleNumber } from "@/lib/raffles/money";
import {
  normalizePublicRaffleNumbers,
  type PublicRaffleNumber,
} from "@/lib/raffles/public-numbers";

type Raffle = {
  title: string;
  description: string | null;
  slug: string;
  priceCents: number;
  totalNumbers: number;
  paymentInstructions?: string | null;
  prizeTitle?: string | null;
  prizeDescription?: string | null;
  pixKey?: string | null;
};

function formatDeadline(iso?: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function extractFallbackPixKey(instructions: string | null | undefined): string {
  if (!instructions) return "";
  const match = instructions.match(
    /(?:chave pix|pix)[:\s]+([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|[0-9a-fA-F-]{32,36}|\+?[0-9]{10,14})/i
  );
  return match?.[1] ? match[1].replace(/[.,;:)]$/, "") : "";
}

export default function RaffleClient({
  raffle,
  numbers,
}: {
  raffle: Raffle;
  numbers: PublicRaffleNumber[];
}) {
  const [liveNumbers, setLiveNumbers] = useState<PublicRaffleNumber[]>(numbers);
  const [selected, setSelected] = useState<number[]>([]);
  const [buyerName, setBuyerName] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [pixCopied, setPixCopied] = useState(false);

  const [order, setOrder] = useState<null | {
    id?: string;
    public_token: string;
    expires_at: string;
    total_cents: number;
    numbers: number[];
    pix_key?: string | null;
  }>(null);

  const [payInfo, setPayInfo] = useState<string | null>(
    raffle.paymentInstructions ?? null
  );

  const [gridFilter, setGridFilter] = useState<"all" | "free" | "reserved" | "paid">("all");
  const [search, setSearch] = useState("");
  const [inputFocused, setInputFocused] = useState(false);
  const [unavailableNotice, setUnavailableNotice] = useState<number[]>([]);
  const cadastroRef = useRef<HTMLElement | null>(null);

  async function refreshNumbers() {
    try {
      const res = await fetch(`/api/raffles/${raffle.slug}/numbers`, {
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (json?.ok && Array.isArray(json.numbers)) {
        setLiveNumbers(normalizePublicRaffleNumbers(json.numbers));
      }
    } catch {
      // silencioso
    }
  }

  useEffect(() => {
    const id = setInterval(() => refreshNumbers(), 5000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raffle.slug]);

  const freeNumbers = useMemo(
    () => liveNumbers.filter((n) => n.status === "free"),
    [liveNumbers]
  );

  const reservedNumbers = useMemo(
    () => liveNumbers.filter((n) => n.status === "reserved"),
    [liveNumbers]
  );

  const paidNumbers = useMemo(
    () => liveNumbers.filter((n) => n.status === "paid"),
    [liveNumbers]
  );

  const availableSet = useMemo(
    () => new Set(freeNumbers.map((n) => n.number)),
    [freeNumbers]
  );

  useEffect(() => {
    const lost = selected.filter((n) => !availableSet.has(n));
    if (lost.length === 0) return;
    setSelected((prev) => prev.filter((n) => availableSet.has(n)));
    if (!loading) {
      setUnavailableNotice((prev) =>
        Array.from(new Set([...prev, ...lost])).sort((a, b) => a - b)
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableSet]);

  const total = raffle.priceCents * selected.length;
  const barActive = selected.length > 0 && !order;
  const showBar = barActive && !inputFocused;
  const selectedLabel = selected.length === 1 ? "número" : "números";

  const prizeName = raffle.prizeTitle?.trim() || raffle.title;
  const prizeText = raffle.prizeDescription?.trim() || raffle.description?.trim() || "";
  const firstNumberLabel = padRaffleNumber(1, raffle.totalNumbers);
  const lastNumberLabel = padRaffleNumber(raffle.totalNumbers, raffle.totalNumbers);
  const deadlineLabel = order ? formatDeadline(order.expires_at) : null;

  const effectivePixKey = (
    order?.pix_key ||
    raffle.pixKey ||
    extractFallbackPixKey(payInfo)
  ).trim();

  function goToCadastro() {
    cadastroRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const sortedAllNumbers = useMemo(
    () => [...liveNumbers].sort((a, b) => a.number - b.number),
    [liveNumbers]
  );

  const filteredGridNumbers = useMemo(() => {
    let base = sortedAllNumbers;
    if (gridFilter !== "all") {
      base = base.filter((n) => n.status === gridFilter);
    }

    const q = search.trim();
    if (!q) return base;
    if (/^\d+$/.test(q)) {
      const qNum = Number(q);
      return base.filter((n) => n.number === qNum);
    }
    return base;
  }, [sortedAllNumbers, gridFilter, search]);

  function toggleNumber(n: number) {
    if (!availableSet.has(n)) return;
    setSelected((prev) =>
      prev.includes(n)
        ? prev.filter((x) => x !== n)
        : [...prev, n].sort((a, b) => a - b)
    );
  }

  function pickRandom(count: number) {
    const unselected = freeNumbers
      .map((n) => n.number)
      .filter((n) => !selected.includes(n));

    if (!unselected.length) return;

    const shuffled = [...unselected].sort(() => 0.5 - Math.random());
    const picked = shuffled.slice(0, count);

    setSelected((prev) => [...prev, ...picked].sort((a, b) => a - b));
  }

  async function copyPix() {
    if (!effectivePixKey) return;
    try {
      await navigator.clipboard.writeText(effectivePixKey);
      setPixCopied(true);
      setTimeout(() => setPixCopied(false), 3000);
    } catch {
      // fallback
    }
  }

  async function reservar() {
    setMsg(null);

    const cleanName = buyerName.trim();
    const cleanPhone = buyerPhone.replace(/\D/g, "");

    if (!cleanName || cleanName.length < 2) {
      setMsg("Por favor, informe seu nome completo.");
      return;
    }
    if (!cleanPhone || cleanPhone.length < 10) {
      setMsg("Por favor, informe um WhatsApp/telefone válido com DDD (mínimo 10 dígitos).");
      return;
    }
    if (selected.length === 0) {
      setMsg("Selecione pelo menos um número.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/reserve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: raffle.slug,
          name: cleanName,
          phone: cleanPhone,
          numbers: selected,
        }),
      });

      const json = await res.json().catch(() => null);

      if (!res.ok || !json?.ok) {
        setMsg(json?.message ?? "Falha ao reservar seus números. Tente novamente.");
        await refreshNumbers();
        return;
      }

      setOrder({
        id: json.order_id,
        public_token: json.public_token,
        expires_at: json.expires_at,
        total_cents: json.total_cents,
        numbers: json.numbers ?? selected,
        pix_key: json.pix_key ?? raffle.pixKey ?? null,
      });

      if (json.payment_instructions) {
        setPayInfo(json.payment_instructions);
      }

      setSelected([]);
      setUnavailableNotice([]);
      await refreshNumbers();

      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setMsg("Erro de conexão ao processar reserva.");
    } finally {
      setLoading(false);
    }
  }

  const pctSold =
    raffle.totalNumbers > 0
      ? Math.round((paidNumbers.length / raffle.totalNumbers) * 100)
      : 0;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 antialiased selection:bg-emerald-500 selection:text-black">
      {/* Cabeçalho dinâmico da campanha */}
      <header className="sticky top-0 z-50 border-b border-zinc-800 bg-zinc-950/85 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-widest text-emerald-400 font-extrabold">
              Campanha Oficial
            </div>
            <h1 className="text-base sm:text-lg font-bold text-white tracking-tight truncate">
              {raffle.title}
            </h1>
          </div>

          <div className="shrink-0 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-bold text-emerald-300">
            {formatBRL(raffle.priceCents)} / nº
          </div>
        </div>
      </header>

      <main
        className={`max-w-6xl mx-auto px-4 py-6 sm:py-8 space-y-6 ${barActive ? "pb-32 sm:pb-8" : ""}`}
        onFocus={(e) => {
          if ((e.target as HTMLElement).tagName === "INPUT") setInputFocused(true);
        }}
        onBlur={(e) => {
          const next = e.relatedTarget as HTMLElement | null;
          if (!next || next.tagName !== "INPUT") setInputFocused(false);
        }}
      >
        {/* Card de Confirmação da Reserva + Chave Pix para copiar */}
        {order && (
          <div className="rounded-2xl border-2 border-emerald-500 bg-emerald-950/40 p-6 space-y-4 shadow-2xl backdrop-blur-md">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-white">
                  Reserva realizada com sucesso!
                </h2>
                <p className="text-xs text-emerald-200 mt-0.5">
                  Seus números estão reservados
                  {deadlineLabel ? (
                    <>
                      {" "}até <b>{deadlineLabel}</b>
                    </>
                  ) : null}
                  . Realize o Pix para garantir sua participação.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOrder(null)}
                className="text-zinc-400 hover:text-white text-xs min-h-[44px] sm:min-h-0 px-3 sm:px-2 py-1 rounded bg-zinc-900 border border-zinc-700"
              >
                ✕ Fechar
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-zinc-950/70 p-4 rounded-xl border border-zinc-800">
              <div>
                <span className="text-zinc-400 block">Pedido:</span>
                <span className="font-mono font-bold text-white">
                  #{order.public_token.slice(0, 8)}
                </span>
              </div>
              <div>
                <span className="text-zinc-400 block">Números reservados:</span>
                <span className="font-mono font-bold text-emerald-400 text-sm">
                  {order.numbers
                    .map((n) => padRaffleNumber(n, raffle.totalNumbers))
                    .join(", ")}
                </span>
              </div>
              <div>
                <span className="text-zinc-400 block">Total a pagar:</span>
                <span className="font-bold text-white text-sm">
                  {formatBRL(order.total_cents)}
                </span>
              </div>
            </div>

            {effectivePixKey ? (
              <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-4 space-y-2">
                <div className="text-xs font-semibold text-zinc-300">
                  Chave Pix para pagamento:
                </div>
                <div className="flex items-center justify-between gap-2 bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2">
                  <span className="font-mono text-emerald-400 font-bold text-sm select-all break-all">
                    {effectivePixKey}
                  </span>
                  <button
                    type="button"
                    onClick={copyPix}
                    className="shrink-0 min-h-[44px] sm:min-h-0 px-4 py-2 sm:px-3 sm:py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm sm:text-xs transition"
                  >
                    {pixCopied ? "✓ Copiada!" : "Copiar chave Pix"}
                  </button>
                </div>
              </div>
            ) : null}

            {payInfo ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 text-xs text-zinc-300 whitespace-pre-line">
                {payInfo}
              </div>
            ) : null}
          </div>
        )}

        {/* Resumo da campanha: prêmio, preço, disponibilidade e chave Pix */}
        <section
          aria-label="Resumo da campanha"
          className="rounded-2xl border border-zinc-800 bg-gradient-to-br from-zinc-900 via-zinc-900/90 to-zinc-950 p-5 sm:p-6 shadow-xl space-y-4"
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-0.5 text-xs font-bold text-emerald-300">
                PRÊMIO DA CAMPANHA
              </div>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                {prizeName}
              </h2>
              {prizeText ? (
                <p className="text-sm text-zinc-300 max-w-2xl leading-relaxed whitespace-pre-line">
                  {prizeText}
                </p>
              ) : null}
              <p className="text-xs text-zinc-400">
                Grade numerada de <b>{firstNumberLabel}</b> a <b>{lastNumberLabel}</b> ({raffle.totalNumbers} números).
              </p>
            </div>

            <div className="shrink-0 rounded-xl bg-zinc-950/80 border border-zinc-800 p-4 min-w-[210px]">
              <div className="text-xs text-zinc-400">Valor por número</div>
              <div className="text-3xl font-extrabold text-emerald-400">
                {formatBRL(raffle.priceCents)}
              </div>
              <div className="text-xs text-zinc-300 mt-1">
                <b>{freeNumbers.length}</b> de {raffle.totalNumbers} disponíveis
              </div>
            </div>
          </div>

          {/* Barra de disponibilidade */}
          <div className="pt-3 border-t border-zinc-800/80 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-zinc-400">
                Confirmados: <b className="text-white">{paidNumbers.length}</b> ({pctSold}%) • Reservados:{" "}
                <b className="text-amber-300">{reservedNumbers.length}</b>
              </span>
              <span className="text-emerald-400 font-bold">
                {freeNumbers.length} disponíveis
              </span>
            </div>
            <div className="w-full bg-zinc-950 rounded-full h-2.5 overflow-hidden border border-zinc-800">
              <div
                className="bg-gradient-to-r from-emerald-500 to-teal-400 h-2.5 rounded-full transition-all duration-500"
                style={{ width: `${paidNumbers.length > 0 ? Math.max(2, pctSold) : 0}%` }}
              />
            </div>
          </div>

          {effectivePixKey ? (
            <div className="pt-3 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="text-zinc-300">
                Chave Pix desta campanha:{" "}
                <span className="font-mono font-bold text-emerald-400 select-all">
                  {effectivePixKey}
                </span>
              </div>
              <button
                type="button"
                onClick={copyPix}
                className="rounded-lg border border-emerald-600/50 bg-emerald-950/40 hover:bg-emerald-900/50 px-3 py-1.5 font-semibold text-emerald-200 transition"
              >
                {pixCopied ? "✓ Chave copiada!" : "Copiar Pix"}
              </button>
            </div>
          ) : null}
        </section>

        {/* Etapa 1: Grade de números */}
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6 space-y-4 shadow-lg shadow-black/30">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-800/80 pb-4">
            <div>
              <h2 className="text-lg sm:text-xl font-bold text-white">
                Escolha seus números
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Toque nos números disponíveis para selecionar.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="w-full sm:w-auto text-xs text-zinc-300 sm:mr-1">
                Adicionar aleatórios:
              </span>
              {[1, 5, 10].map((qty) => (
                <button
                  key={qty}
                  type="button"
                  onClick={() => pickRandom(qty)}
                  className="min-h-[44px] sm:min-h-0 min-w-[56px] px-4 py-2 sm:min-w-0 sm:px-2.5 sm:py-1 text-base sm:text-xs rounded-lg border border-zinc-700 bg-zinc-800/80 hover:bg-zinc-700 text-zinc-200 font-medium transition"
                >
                  +{qty}
                </button>
              ))}
            </div>
          </div>

          {/* Filtros de status e busca */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setGridFilter("all")}
                className={`rounded-lg border px-2.5 py-1.5 transition ${
                  gridFilter === "all"
                    ? "border-zinc-500 bg-zinc-800 text-white font-semibold"
                    : "border-zinc-800 bg-zinc-950/50 text-zinc-400 hover:bg-zinc-800/60"
                }`}
              >
                Todos ({sortedAllNumbers.length})
              </button>
              <button
                type="button"
                onClick={() => setGridFilter("free")}
                className={`rounded-lg border px-2.5 py-1.5 transition ${
                  gridFilter === "free"
                    ? "border-zinc-500 bg-zinc-800 text-white font-semibold"
                    : "border-zinc-800 bg-zinc-950/50 text-zinc-400 hover:bg-zinc-800/60"
                }`}
              >
                Disponíveis ({freeNumbers.length})
              </button>
              <button
                type="button"
                onClick={() => setGridFilter("reserved")}
                className={`rounded-lg border px-2.5 py-1.5 transition ${
                  gridFilter === "reserved"
                    ? "border-amber-500/60 bg-amber-950/40 text-amber-200 font-semibold"
                    : "border-zinc-800 bg-zinc-950/50 text-zinc-400 hover:bg-zinc-800/60"
                }`}
              >
                Reservados ({reservedNumbers.length})
              </button>
              <button
                type="button"
                onClick={() => setGridFilter("paid")}
                className={`rounded-lg border px-2.5 py-1.5 transition ${
                  gridFilter === "paid"
                    ? "border-emerald-500/60 bg-emerald-950/40 text-emerald-200 font-semibold"
                    : "border-zinc-800 bg-zinc-950/50 text-zinc-400 hover:bg-zinc-800/60"
                }`}
              >
                Confirmados ({paidNumbers.length})
              </button>
            </div>

            <div className="w-full sm:w-56">
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                enterKeyHint="search"
                autoComplete="off"
                aria-label="Buscar número na grade"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar número..."
                className="w-full rounded-xl border border-zinc-700/80 bg-zinc-950/60 px-3.5 py-2.5 sm:py-1.5 text-base sm:text-xs outline-none focus:border-emerald-500 text-zinc-100 placeholder:text-zinc-400 transition"
              />
            </div>
          </div>

          {/* Grade de Botões dos Números (sem expor nome ou telefone de compradores) */}
          {filteredGridNumbers.length === 0 ? (
            <div className="py-12 text-center text-zinc-400 text-sm">
              Nenhum número encontrado para este filtro.
            </div>
          ) : (
            <div
              role="group"
              aria-label="Grade de números"
              className="grid grid-cols-5 sm:grid-cols-10 md:grid-cols-12 gap-2 sm:max-h-[520px] sm:overflow-y-auto p-1 rounded-xl border border-zinc-800/60 bg-zinc-950/40"
            >
              {filteredGridNumbers.map((n) => {
                const isSelected = selected.includes(n.number);
                const isReserved = n.status === "reserved";
                const isPaid = n.status === "paid";
                const label = padRaffleNumber(n.number, raffle.totalNumbers);

                if (isPaid) {
                  return (
                    <div
                      key={n.number}
                      role="img"
                      aria-label={`Número ${label} confirmado`}
                      className="h-12 sm:h-11 overflow-hidden rounded-xl font-mono text-xs sm:text-sm font-bold flex flex-col items-center justify-center gap-0.5 bg-emerald-950/35 text-emerald-300/80 border border-emerald-700/40 cursor-not-allowed select-none"
                      title={`Número ${label} indisponível (confirmado)`}
                    >
                      <span>{label}</span>
                      <span className="text-[9px] font-semibold leading-none">Pago</span>
                    </div>
                  );
                }

                if (isReserved) {
                  return (
                    <div
                      key={n.number}
                      role="img"
                      aria-label={`Número ${label} reservado`}
                      className="h-12 sm:h-11 overflow-hidden rounded-xl font-mono text-xs sm:text-sm font-bold flex flex-col items-center justify-center gap-0.5 bg-amber-500/15 text-amber-300 border border-amber-500/50 cursor-not-allowed select-none opacity-90"
                      title={`Número ${label} reservado`}
                    >
                      <span>{label}</span>
                      <span className="text-[9px] font-semibold leading-none">Reservado</span>
                    </div>
                  );
                }

                return (
                  <button
                    key={n.number}
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`Número ${label}`}
                    onClick={() => toggleNumber(n.number)}
                    className={`h-12 sm:h-11 rounded-xl font-mono text-xs sm:text-sm font-bold flex flex-col items-center justify-center transition-all ${
                      isSelected
                        ? "bg-emerald-500 text-zinc-950 shadow-md shadow-emerald-500/30 scale-105 border-2 border-emerald-300 font-extrabold"
                        : "bg-zinc-900/90 text-zinc-200 hover:bg-zinc-800 hover:text-white border border-zinc-800/90 hover:border-zinc-700"
                    }`}
                  >
                    <span>{label}</span>
                    {isSelected && (
                      <span aria-hidden="true" className="text-[10px] -mt-0.5 leading-none font-bold">
                        ✓
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Etapa 2: Cadastro e Reserva */}
        <section
          ref={cadastroRef}
          id="cadastro"
          className="scroll-mt-20 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6 space-y-4 shadow-lg shadow-black/30"
        >
          <div>
            <h2 className="text-lg font-bold text-white">
              Preencha seus dados para reservar
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Seus dados ficam visíveis apenas para a organização responsável pela rifa para identificação do pagamento.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="buyer-name" className="text-sm sm:text-xs font-medium text-zinc-300">
                Nome completo
              </label>
              <input
                id="buyer-name"
                name="name"
                type="text"
                autoComplete="name"
                className="mt-1 w-full rounded-xl border border-zinc-700/80 bg-zinc-950/60 px-3.5 py-3 sm:py-2.5 text-base sm:text-sm outline-none focus:border-emerald-500 placeholder:text-zinc-400 transition"
                value={buyerName}
                onChange={(e) => setBuyerName(e.target.value)}
                placeholder="Seu nome completo"
              />
            </div>

            <div>
              <label htmlFor="buyer-phone" className="text-sm sm:text-xs font-medium text-zinc-300">
                WhatsApp / Telefone com DDD
              </label>
              <input
                id="buyer-phone"
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                className="mt-1 w-full rounded-xl border border-zinc-700/80 bg-zinc-950/60 px-3.5 py-3 sm:py-2.5 text-base sm:text-sm outline-none focus:border-emerald-500 placeholder:text-zinc-400 transition"
                value={buyerPhone}
                onChange={(e) => setBuyerPhone(e.target.value)}
                placeholder="(11) 99999-9999"
              />
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-sm sm:text-xs text-zinc-300">
              <span>Números selecionados ({selected.length}):</span>
              {selected.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelected([])}
                  className="min-h-[44px] sm:min-h-0 px-2 text-rose-300 hover:text-rose-200 underline font-medium"
                >
                  Limpar todos
                </button>
              )}
            </div>

            {selected.length === 0 ? (
              <div className="text-sm sm:text-xs text-zinc-400 py-1 italic">
                Toque nos números disponíveis acima para selecioná-los.
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pr-1">
                {selected.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => toggleNumber(n)}
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 border border-emerald-500/50 px-2.5 py-1.5 sm:px-2 sm:py-0.5 text-sm sm:text-xs font-mono font-bold text-emerald-300 hover:bg-rose-950 hover:border-rose-700 hover:text-rose-300 transition"
                  >
                    {padRaffleNumber(n, raffle.totalNumbers)} <span aria-hidden="true">✕</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-zinc-800/80">
            <div>
              <div className="text-xs text-zinc-400">Total a pagar:</div>
              <div className="text-2xl font-extrabold text-emerald-400">
                {formatBRL(total)}
              </div>
            </div>

            <button
              type="button"
              onClick={reservar}
              disabled={loading || selected.length === 0}
              className="min-h-[48px] rounded-xl bg-emerald-500 hover:bg-emerald-400 active:bg-emerald-600 disabled:opacity-50 disabled:cursor-not-allowed px-6 py-3.5 text-sm font-bold text-zinc-950 transition shadow-lg shadow-emerald-950/40"
            >
              {loading
                ? "Processando reserva..."
                : selected.length === 0
                ? "Selecione números na grade acima"
                : `Reservar ${selected.length} ${selectedLabel} — ${formatBRL(total)}`}
            </button>
          </div>

          {msg && (
            <div
              role="alert"
              className="rounded-xl border border-rose-900/50 bg-rose-950/40 p-3 text-xs sm:text-sm text-rose-200"
            >
              ⚠️ {msg}
            </div>
          )}
        </section>

        {/* Etapa 3: Instruções do Pix manual */}
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6 space-y-3 shadow-lg shadow-black/30">
          <h2 className="text-lg font-bold text-white">Como funciona o pagamento via Pix</h2>
          <ol className="list-decimal list-inside space-y-2 text-sm sm:text-xs text-zinc-300 leading-relaxed">
            <li>Escolha seus números disponíveis na grade acima.</li>
            <li>Informe seu nome e telefone e clique em <b>Reservar</b>.</li>
            <li>
              Copie a chave Pix exibida na confirmação da reserva e realize a transferência do valor exato para que o organizador confirme seu pedido.
            </li>
          </ol>
        </section>
      </main>

      {showBar && (
        <div
          role="region"
          aria-label="Resumo da seleção"
          className="fixed inset-x-0 bottom-0 z-40 sm:hidden border-t border-zinc-800 bg-zinc-950/95 backdrop-blur-md"
          style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
        >
          <div className="mx-auto max-w-6xl flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0" aria-live="polite">
              <div className="text-xs text-zinc-300">
                {selected.length} {selected.length === 1 ? "número selecionado" : "números selecionados"}
              </div>
              <div className="text-lg font-extrabold text-emerald-400 leading-tight">
                {formatBRL(total)}
              </div>
            </div>
            <button
              type="button"
              onClick={goToCadastro}
              className="shrink-0 min-h-[48px] rounded-xl bg-emerald-500 active:bg-emerald-600 px-6 text-sm font-bold text-zinc-950 shadow-lg shadow-emerald-950/40"
            >
              Continuar
            </button>
          </div>
        </div>
      )}

      {unavailableNotice.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-x-4 top-16 z-50 mx-auto max-w-md rounded-xl border border-amber-500/60 bg-zinc-950/95 p-3 shadow-2xl backdrop-blur-md"
        >
          <p className="text-sm text-amber-200">
            {unavailableNotice.length === 1
              ? `O número ${padRaffleNumber(unavailableNotice[0], raffle.totalNumbers)} deixou de estar disponível e saiu da sua seleção.`
              : `Os números ${unavailableNotice
                  .map((n) => padRaffleNumber(n, raffle.totalNumbers))
                  .join(", ")} deixaram de estar disponíveis e saíram da sua seleção.`}{" "}
            Revise sua seleção antes de reservar.
          </p>
          <button
            type="button"
            onClick={() => setUnavailableNotice([])}
            className="mt-2 min-h-[44px] sm:min-h-0 rounded-lg border border-amber-500/50 px-4 py-2 sm:py-1 text-sm font-semibold text-amber-100 hover:bg-amber-500/10"
          >
            Entendi
          </button>
        </div>
      )}
    </div>
  );
}
