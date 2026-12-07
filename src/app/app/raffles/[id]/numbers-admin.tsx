"use client";

import { useEffect, useMemo, useState } from "react";
import { formatBRL, padRaffleNumber } from "@/lib/raffles/money";

type NumRow = {
  number: number;
  status: string | null;
  locked_until: string | null;
  buyer_name: string | null;
  buyer_phone: string | null;
  confirmed_at: string | null;
  order_id: string | null;
  reservation_version: string;
};

type OrderSummary = {
  id: string;
  public_token: string;
  total_cents: number;
  status: string;
  expires_at: string;
  numbers: number[];
};

type RaffleMeta = {
  id: string;
  total_numbers: number;
  price_cents?: number | null;
  slug: string;
  status: string | null;
  reserve_unit: string | null;
  reserve_value: number | null;
  draw_date: string | null;
};

function isLocked(lockedUntil: string | null) {
  if (!lockedUntil) return false;
  return new Date(lockedUntil).getTime() > Date.now();
}

function isExpiredReserved(n: NumRow) {
  return (
    n.status === "reserved" &&
    n.locked_until !== null &&
    new Date(n.locked_until).getTime() <= Date.now()
  );
}

function formatLeft(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;

  if (d > 0) return `${d}d ${String(h).padStart(2, "0")}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

function reserveRuleLabel(_r: RaffleMeta | null) {
  return "24 horas (expira automaticamente após o prazo)";
}

export default function NumbersAdmin({ raffleId }: { raffleId: string }) {
  const [loading, setLoading] = useState(true);
  const [numbers, setNumbers] = useState<NumRow[]>([]);
  const [ordersById, setOrdersById] = useState<Record<string, OrderSummary>>({});
  const [raffle, setRaffle] = useState<RaffleMeta | null>(null);
  const [msg, setMsg] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);

  const [filter, setFilter] = useState<"all" | "free" | "reserved" | "expired" | "confirmed">("all");
  const [q, setQ] = useState("");

  // modal
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<NumRow | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/raffles/${raffleId}/numbers`, {
        cache: "no-store",
        credentials: "include",
      });

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        setMsg({ text: data?.message ?? "Falha ao carregar números", type: "error" });
        setNumbers([]);
        setOrdersById({});
        setRaffle(null);
        return;
      }

      setNumbers(data?.numbers ?? []);
      setOrdersById(data?.orders_by_id ?? {});
      setRaffle(data?.raffle ?? null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    const onSync = () => load();
    window.addEventListener("raffle-data-changed", onSync);
    return () => window.removeEventListener("raffle-data-changed", onSync);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raffleId]);

  const stats = useMemo(() => {
    let free = 0;
    let reserved = 0;
    let expired = 0;
    let noDeadline = 0;
    let confirmed = 0;

    for (const n of numbers) {
      const st = n.status ?? "free";
      if (st === "confirmed" || st === "paid") {
        confirmed++;
      } else if (st === "reserved") {
        if (n.locked_until === null) {
          noDeadline++;
          reserved++;
        } else if (isLocked(n.locked_until)) {
          reserved++;
        } else {
          expired++;
        }
      } else {
        free++;
      }
    }
    return { free, reserved, expired, noDeadline, confirmed, total: numbers.length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [numbers, tick]);

  const filtered = useMemo(() => {
    let arr = numbers;

    if (filter !== "all") {
      arr = arr.filter((n) => {
        const s = n.status ?? "free";
        if (filter === "confirmed") return s === "confirmed" || s === "paid";
        if (filter === "expired") return isExpiredReserved(n);
        if (filter === "reserved") return s === "reserved";
        return s === filter;
      });
    }

    const qq = q.trim();
    if (qq) {
      const asNum = Number(qq);
      if (Number.isFinite(asNum)) arr = arr.filter((n) => n.number === asNum);
      else {
        const asNum2 = Number(qq.replace(/^0+/, ""));
        if (Number.isFinite(asNum2)) arr = arr.filter((n) => n.number === asNum2);
      }
    }

    return arr;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [numbers, filter, q, tick]);

  function openModal(n: NumRow) {
    setSel(n);
    setName(n.buyer_name ?? "");
    setPhone(n.buyer_phone ?? "");
    setModalError(null);
    setOpen(true);
  }

  async function act(action: "reserve" | "confirm" | "free", allowExpired = false) {
    if (!sel) return;
    if (action === "reserve" && (!name.trim() || !phone.trim())) {
      setModalError("Informe nome e telefone para reservar.");
      return;
    }
    if (action === "confirm" && !sel.order_id && !name.trim() && !sel.buyer_name?.trim()) {
      setModalError("Informe o nome do comprador para confirmar o pagamento avulso.");
      return;
    }

    setSaving(true);
    setModalError(null);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/raffles/${raffleId}/numbers/update`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action,
          number: sel.number,
          buyer_name: name,
          buyer_phone: phone,
          allow_expired: allowExpired,
          expected_order_id: sel.order_id,
          reservation_version: sel.reservation_version,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        const errText = data?.message ?? "Falha ao executar operação.";
        if (action === "confirm" && res.status === 409) {
          setOpen(false);
          await load();
        }
        setModalError(errText);
        setMsg({ text: errText, type: "error" });
        return;
      }

      if (action === "confirm") {
        setMsg({
          text: data.confirmed_via_order
            ? data.already_confirmed
              ? `Pedido já estava confirmado (${data.numbers_confirmed} número(s)).`
              : `Pedido inteiro confirmado com sucesso! ${data.numbers_confirmed} número(s) marcados como pagos.`
            : data.already_confirmed
            ? `Número ${padRaffleNumber(sel.number, total)} já estava pago.`
            : `Pagamento avulso do número ${padRaffleNumber(sel.number, total)} confirmado!`,
          type: "success",
        });
      }

      setOpen(false);
      setSel(null);
      await load();
      window.dispatchEvent(new Event("raffle-data-changed"));
    } finally {
      setSaving(false);
    }
  }

  async function runBatch(action: "apply_24h_all" | "release_expired") {
    const confirmText =
      action === "apply_24h_all"
        ? `Aplicar prazo de 24 horas para todas as ${stats.noDeadline} cota(s) reservadas sem prazo definido?`
        : `Liberar todas as ${stats.expired} cota(s) com reserva expirada (+24h) de volta para livre?`;

    if (!confirm(confirmText)) return;

    setBatchLoading(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/raffles/${raffleId}/numbers/update`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setMsg({ text: data?.message ?? "Falha ao executar ação em lote", type: "error" });
        return;
      }

      if (action === "apply_24h_all") {
        setMsg({
          text: `Regra de 24h aplicada em ${data?.updated_count ?? 0} cota(s) reservada(s).`,
          type: "success",
        });
      } else {
        setMsg({
          text: `${data?.released_count ?? 0} cota(s) expirada(s) liberada(s) para venda.`,
          type: "success",
        });
      }
      await load();
      window.dispatchEvent(new Event("raffle-data-changed"));
    } finally {
      setBatchLoading(false);
    }
  }

  const total = raffle?.total_numbers ?? 100;
  const linkedOrder = sel?.order_id ? ordersById[sel.order_id] ?? null : null;
  const linkedOrderExpired =
    linkedOrder !== null && new Date(linkedOrder.expires_at).getTime() <= Date.now();
  const selIsExpired = sel ? isExpiredReserved(sel) || linkedOrderExpired : false;

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-lg font-semibold">
            Números ({padRaffleNumber(1, total)}–{padRaffleNumber(total, total)})
          </div>

          <div className="text-xs text-zinc-400 mt-1">
            Regra de reserva: <span className="text-zinc-200 font-semibold">{reserveRuleLabel(raffle)}</span>
            {raffle?.draw_date ? (
              <>
                {" "}• sorteio:{" "}
                <span className="text-zinc-200">
                  {new Date(raffle.draw_date).toLocaleDateString("pt-BR")}
                </span>
              </>
            ) : null}
          </div>

          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <div className="rounded-xl border border-zinc-700 bg-zinc-950/25 px-3 py-1">
              Livres: <span className="text-zinc-100 font-semibold">{stats.free}</span>
            </div>
            <div className="rounded-xl border border-amber-700/40 bg-amber-950/30 px-3 py-1">
              Reservados: <span className="text-zinc-100 font-semibold">{stats.reserved}</span>
            </div>
            {stats.expired > 0 && (
              <div className="rounded-xl border border-rose-700/40 bg-rose-950/30 px-3 py-1">
                Expirados (+24h): <span className="text-rose-200 font-semibold">{stats.expired}</span>
              </div>
            )}
            {stats.noDeadline > 0 && (
              <div className="rounded-xl border border-amber-600/50 bg-amber-950/50 px-3 py-1">
                Sem prazo 24h: <span className="text-amber-200 font-semibold">{stats.noDeadline}</span>
              </div>
            )}
            <div className="rounded-xl border border-emerald-700/40 bg-emerald-950/30 px-3 py-1">
              Confirmados: <span className="text-zinc-100 font-semibold">{stats.confirmed}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {stats.noDeadline > 0 && (
            <button
              disabled={batchLoading}
              onClick={() => runBatch("apply_24h_all")}
              className="rounded-xl border border-amber-600/50 bg-amber-950/40 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-950/60 disabled:opacity-60"
            >
              Aplicar 24h nos sem prazo ({stats.noDeadline})
            </button>
          )}

          {stats.expired > 0 && (
            <button
              disabled={batchLoading}
              onClick={() => runBatch("release_expired")}
              className="rounded-xl border border-rose-700/50 bg-rose-950/40 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-950/60 disabled:opacity-60"
            >
              Liberar expirados ({stats.expired})
            </button>
          )}

          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar nº (ex: 26)"
            className="w-40 rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-sm outline-none"
          />

          <select
            className="rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-sm outline-none"
            value={filter}
            onChange={(e) => setFilter(e.target.value as any)}
          >
            <option value="all">Todos</option>
            <option value="free">Livres</option>
            <option value="reserved">Reservados</option>
            <option value="expired">Expirados (+24h)</option>
            <option value="confirmed">Confirmados</option>
          </select>

          <button
            onClick={() => {
              setMsg(null);
              load();
            }}
            className="rounded-xl border border-zinc-800 bg-white/5 px-3 py-2 text-sm hover:bg-white/10"
          >
            Atualizar
          </button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-zinc-300">
        <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/30 px-3 py-2">
          <span className="inline-block h-3 w-3 rounded bg-zinc-700/40 border border-zinc-600" />
          Livre
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/30 px-3 py-2">
          <span className="inline-block h-3 w-3 rounded bg-amber-900/40 border border-amber-700/50" />
          Reservado (24h)
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/30 px-3 py-2">
          <span className="inline-block h-3 w-3 rounded bg-rose-900/40 border border-rose-700/50" />
          Reserva expirada (+24h)
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/30 px-3 py-2">
          <span className="inline-block h-3 w-3 rounded bg-emerald-900/40 border border-emerald-700/50" />
          Confirmado (Pago)
        </div>
      </div>

      <div className="mt-4 grid grid-cols-5 sm:grid-cols-8 md:grid-cols-10 gap-2">
        {filtered.map((n) => {
          const st = n.status ?? "free";
          const isConfirmed = st === "confirmed" || st === "paid";
          const locked = st === "reserved" && isLocked(n.locked_until);
          const expired = isExpiredReserved(n);

          const base =
            "rounded-xl border px-2 py-2 text-center text-sm font-semibold select-none cursor-pointer";

          const cls = isConfirmed
            ? "border-emerald-700/50 bg-emerald-950/40 hover:bg-emerald-950/55"
            : st === "reserved"
            ? expired
              ? "border-rose-700/50 bg-rose-950/30 hover:bg-rose-950/45 text-rose-200"
              : "border-amber-700/50 bg-amber-950/35 hover:bg-amber-950/50"
            : "border-zinc-800 bg-zinc-950/30 hover:bg-white/10";

          let title = "Livre";
          if (isConfirmed) title = `Confirmado • ${n.buyer_name ?? ""}`.trim();
          if (st === "reserved") {
            if (locked && n.locked_until) {
              const left = new Date(n.locked_until).getTime() - Date.now();
              title = `Reservado • ${n.buyer_name ?? ""} • faltam ${formatLeft(left)}`.trim();
            } else if (expired) {
              title = `Reserva expirada (+24h) • ${n.buyer_name ?? ""}`.trim();
            } else {
              title = `Reservado (sem prazo 24h) • ${n.buyer_name ?? ""}`.trim();
            }
          }

          return (
            <button
              type="button"
              key={n.number}
              onClick={() => openModal(n)}
              className={`${base} ${cls}`}
              title={title}
            >
              {padRaffleNumber(n.number, total)}
            </button>
          );
        })}
      </div>

      {loading && <div className="mt-4 text-sm text-zinc-400">Carregando...</div>}
      {msg && (
        <div
          role={msg.type === "error" ? "alert" : "status"}
          className={`mt-4 text-sm rounded-xl border p-3 ${
            msg.type === "success"
              ? "border-emerald-800 bg-emerald-950/40 text-emerald-200"
              : "border-rose-800 bg-rose-950/40 text-rose-200"
          }`}
        >
          {msg.text}
        </div>
      )}

      {open && sel && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Gerenciar número ${padRaffleNumber(sel.number, total)}`}
            className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-950 p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-lg font-bold">
                  Número {padRaffleNumber(sel.number, total)}
                </div>

                <div className="text-xs text-zinc-400 mt-1">
                  status atual:{" "}
                  <span className="text-zinc-200 font-semibold">
                    {sel.status === "paid" ? "pago" : sel.status === "reserved" ? "reservado" : sel.status ?? "livre"}
                  </span>
                  {sel.status === "reserved" && sel.locked_until ? (
                    <>
                      {" "}•{" "}
                      {isLocked(sel.locked_until) ? (
                        <span className="text-amber-200">
                          faltam {formatLeft(new Date(sel.locked_until).getTime() - Date.now())}
                        </span>
                      ) : (
                        <span className="text-rose-300">reserva expirada (+24h)</span>
                      )}
                    </>
                  ) : sel.status === "reserved" ? (
                    <span className="text-amber-200"> • sem prazo definido</span>
                  ) : null}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-xl border border-zinc-800 bg-white/5 px-3 py-2 text-sm hover:bg-white/10"
              >
                Fechar
              </button>
            </div>

            {/* Resumo explícito do pedido ou da reserva avulsa ANTES da confirmação */}
            {linkedOrder ? (
              <div className="mt-4 rounded-xl border border-emerald-800/60 bg-emerald-950/25 p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-emerald-300">
                    Pedido vinculado #{linkedOrder.public_token.slice(0, 8)}
                  </span>
                  <span className="font-bold text-white text-sm">
                    Total: {formatBRL(linkedOrder.total_cents)}
                  </span>
                </div>
                <div>
                  <span className="text-zinc-400 block mb-1">
                    Números envolvidos neste pedido ({linkedOrder.numbers.length}):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {linkedOrder.numbers.map((n) => (
                      <span
                        key={n}
                        className="rounded bg-zinc-900 border border-emerald-700/40 px-2 py-0.5 font-mono font-bold text-emerald-200"
                      >
                        {padRaffleNumber(n, total)}
                      </span>
                    ))}
                  </div>
                </div>
                <p className="text-zinc-300">
                  A confirmação nesta aba dará baixa no <b>pedido inteiro</b>, no pagamento e em todos os números acima.
                </p>
              </div>
            ) : sel.status !== "paid" ? (
              <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3 text-xs text-zinc-300 space-y-1">
                <div className="font-semibold text-zinc-100">
                  Reserva manual avulsa (sem pedido vinculado)
                </div>
                <div>
                  Número envolvido:{" "}
                  <span className="font-mono font-bold text-emerald-300">
                    {padRaffleNumber(sel.number, total)}
                  </span>
                  {raffle?.price_cents ? (
                    <>
                      {" "}• Total: <b className="text-white">{formatBRL(raffle.price_cents)}</b>
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="mt-4 grid gap-3">
              <div>
                <label className="text-xs text-zinc-400">Nome</label>
                <input
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900/40 px-3 py-2 text-sm outline-none disabled:opacity-60"
                  value={name}
                  disabled={Boolean(linkedOrder)}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex: João"
                />
              </div>

              <div>
                <label className="text-xs text-zinc-400">Telefone</label>
                <input
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900/40 px-3 py-2 text-sm outline-none disabled:opacity-60"
                  value={phone}
                  disabled={Boolean(linkedOrder)}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="(xx) 9xxxx-xxxx"
                />
              </div>

              <div className="mt-2 flex flex-wrap gap-2">
                {sel.status !== "paid" && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => act("confirm", selIsExpired)}
                    className="rounded-xl border border-emerald-700/60 bg-emerald-950/50 px-4 py-2 text-sm font-semibold text-emerald-200 hover:bg-emerald-900/60 disabled:opacity-60"
                  >
                    {saving
                      ? "..."
                      : linkedOrder
                      ? selIsExpired
                        ? `Confirmar pedido vencido (${formatBRL(linkedOrder.total_cents)})`
                        : `Confirmar pedido (${formatBRL(linkedOrder.total_cents)})`
                      : "Confirmar pagamento avulso"}
                  </button>
                )}

                {sel.status !== "paid" && !linkedOrder && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => act("reserve")}
                    className="rounded-xl border border-amber-700/40 bg-amber-950/30 px-4 py-2 text-sm font-semibold text-amber-200 hover:bg-amber-950/45 disabled:opacity-60"
                  >
                    {saving ? "..." : "Reservar (24h)"}
                  </button>
                )}

                {sel.status === "reserved" && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => act("free")}
                    className="rounded-xl border border-zinc-700 bg-white/5 px-4 py-2 text-sm font-semibold hover:bg-white/10 disabled:opacity-60"
                  >
                    {saving ? "..." : "Liberar"}
                  </button>
                )}
              </div>

              {modalError && (
                <div
                  role="alert"
                  className="mt-2 text-xs rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-rose-200"
                >
                  {modalError}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
