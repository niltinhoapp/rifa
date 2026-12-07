"use client";

import { useEffect, useMemo, useState } from "react";
import { formatBRL, padRaffleNumber } from "@/lib/raffles/money";

type OrderItem = {
  id: string;
  public_token: string;
  buyer_name: string;
  buyer_phone: string;
  total_cents: number;
  status: "pending" | "paid" | "cancelled" | "expired";
  expires_at: string;
  created_at: string;
  reserved_at: string;
  numbers: number[];
  has_reserved_numbers?: boolean;
};

function msLeft(expiresAt: string) {
  const ts = new Date(expiresAt).getTime();
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, ts - Date.now());
}

function formatCountdown(ms: number) {
  if (ms <= 0) return "Expirado";
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return `${String(h).padStart(2, "0")}h ${String(m).padStart(2, "0")}m ${String(ss).padStart(2, "0")}s`;
}

export default function OrdersAdmin({
  raffleId,
  totalNumbers = 500,
}: {
  raffleId: string;
  totalNumbers?: number;
}) {
  const [loading, setLoading] = useState(true);
  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [filter, setFilter] = useState<"all" | "pending" | "paid" | "expired">("pending");
  const [search, setSearch] = useState("");
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    order: OrderItem;
    force: boolean;
  } | null>(null);

  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);

  async function loadOrders() {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/raffles/${raffleId}/orders`, {
        cache: "no-store",
        credentials: "include",
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        setOrders(data.orders ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadOrders();
    const onSync = () => loadOrders();
    window.addEventListener("raffle-data-changed", onSync);
    return () => window.removeEventListener("raffle-data-changed", onSync);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raffleId]);

  async function executeConfirmOrder(ord: OrderItem, force: boolean) {
    setActionLoading(ord.id);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/orders/confirm", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: ord.id, force }),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok || !data?.ok) {
        setMsg({ text: data?.message ?? "Falha ao confirmar pedido", type: "error" });
        return;
      }

      setPendingConfirm(null);
      setMsg({
        text: data.already_confirmed
          ? `Pedido #${ord.public_token.slice(0, 8)} já estava confirmado (${data.numbers_confirmed} número(s)).`
          : `Pedido #${ord.public_token.slice(0, 8)} confirmado com sucesso! ${data.numbers_confirmed} número(s) marcados como pagos (${formatBRL(ord.total_cents)}).`,
        type: "success",
      });
      await loadOrders();
      window.dispatchEvent(new Event("raffle-data-changed"));
    } catch (e: any) {
      setMsg({ text: e?.message ?? "Erro na requisição", type: "error" });
    } finally {
      setActionLoading(null);
    }
  }

  async function releaseOrderNumbers(ord: OrderItem) {
    if (!ord.numbers.length) return;
    if (!confirm(`Liberar ${ord.numbers.length} número(s) reservados deste pedido expirado?`)) return;

    setActionLoading(ord.id);
    setMsg(null);
    try {
      let released = 0;
      for (const n of ord.numbers) {
        const res = await fetch(`/api/admin/raffles/${raffleId}/numbers/update`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "free", number: n }),
        });
        if (res.ok) released++;
      }

      setMsg({
        text: `${released} número(s) liberado(s) de volta para venda.`,
        type: "success",
      });
      await loadOrders();
      window.dispatchEvent(new Event("raffle-data-changed"));
    } catch (e: any) {
      setMsg({ text: e?.message ?? "Erro ao liberar números", type: "error" });
    } finally {
      setActionLoading(null);
    }
  }

  const stats = useMemo(() => {
    let pending = 0;
    let paid = 0;
    let expired = 0;
    for (const o of orders) {
      if (o.status === "paid") paid++;
      else if (o.status === "pending") {
        if (msLeft(o.expires_at) > 0) pending++;
        else expired++;
      } else if (o.status === "expired") {
        expired++;
      }
    }
    return { pending, paid, expired, total: orders.length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, tick]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();

    return orders.filter((o) => {
      const isTimeExpired = o.status === "pending" && msLeft(o.expires_at) <= 0;

      if (filter === "pending" && (o.status !== "pending" || isTimeExpired)) return false;
      if (filter === "paid" && o.status !== "paid") return false;
      if (filter === "expired" && o.status !== "expired" && !isTimeExpired) return false;

      if (q) {
        const matchesName = o.buyer_name.toLowerCase().includes(q);
        const matchesPhone = o.buyer_phone.includes(q);
        const matchesToken = o.public_token.toLowerCase().includes(q);
        const matchesNumber = o.numbers.some(
          (n) => String(n).includes(q) || padRaffleNumber(n, totalNumbers).includes(q)
        );
        return matchesName || matchesPhone || matchesToken || matchesNumber;
      }

      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, filter, search, tick, totalNumbers]);

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-4">
        <div>
          <h2 className="text-lg font-bold text-zinc-100">Pedidos (Pix manual • Regra 24h)</h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Confira o recebimento no banco, localize o pedido e confirme o pagamento do pedido inteiro de uma só vez.
          </p>
        </div>

        <button
          onClick={loadOrders}
          disabled={loading}
          className="rounded-xl border border-zinc-800 bg-white/5 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/10 transition"
        >
          {loading ? "Carregando..." : "↻ Atualizar"}
        </button>
      </div>

      {msg && (
        <div
          role={msg.type === "error" ? "alert" : "status"}
          className={`rounded-xl border p-3 text-xs ${
            msg.type === "success"
              ? "border-emerald-800 bg-emerald-950/40 text-emerald-200"
              : "border-rose-800 bg-rose-950/40 text-rose-200"
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Contadores e Filtros */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2 text-xs">
          <button
            onClick={() => setFilter("pending")}
            className={`rounded-xl px-3 py-1.5 border transition ${
              filter === "pending"
                ? "border-amber-600 bg-amber-950/50 text-amber-200 font-semibold"
                : "border-zinc-800 bg-zinc-950/40 text-zinc-400 hover:bg-white/5"
            }`}
          >
            Aguardando Pagamento ({stats.pending})
          </button>
          <button
            onClick={() => setFilter("paid")}
            className={`rounded-xl px-3 py-1.5 border transition ${
              filter === "paid"
                ? "border-emerald-600 bg-emerald-950/50 text-emerald-200 font-semibold"
                : "border-zinc-800 bg-zinc-950/40 text-zinc-400 hover:bg-white/5"
            }`}
          >
            Confirmados / Pagos ({stats.paid})
          </button>
          <button
            onClick={() => setFilter("expired")}
            className={`rounded-xl px-3 py-1.5 border transition ${
              filter === "expired"
                ? "border-zinc-600 bg-zinc-800 text-zinc-200 font-semibold"
                : "border-zinc-800 bg-zinc-950/40 text-zinc-400 hover:bg-white/5"
            }`}
          >
            Expirados ({stats.expired})
          </button>
          <button
            onClick={() => setFilter("all")}
            className={`rounded-xl px-3 py-1.5 border transition ${
              filter === "all"
                ? "border-zinc-600 bg-zinc-800 text-zinc-200 font-semibold"
                : "border-zinc-800 bg-zinc-950/40 text-zinc-400 hover:bg-white/5"
            }`}
          >
            Todos ({stats.total})
          </button>
        </div>

        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por comprador, WhatsApp, token ou nº..."
          className="rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-1.5 text-xs text-zinc-200 outline-none w-full sm:w-64 focus:border-zinc-600"
        />
      </div>

      {/* Tabela de Pedidos */}
      <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950/30">
        <table className="w-full text-left text-xs text-zinc-300">
          <thead className="border-b border-zinc-800 bg-zinc-950/60 text-[11px] uppercase tracking-wider text-zinc-400">
            <tr>
              <th className="p-3">Pedido / Token</th>
              <th className="p-3">Comprador</th>
              <th className="p-3">Números</th>
              <th className="p-3">Total</th>
              <th className="p-3">Validade (24h)</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Ação</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60">
            {filteredOrders.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-6 text-center text-zinc-500">
                  Nenhum pedido encontrado nesta categoria.
                </td>
              </tr>
            ) : (
              filteredOrders.map((ord) => {
                const left = msLeft(ord.expires_at);
                const isPaid = ord.status === "paid";
                const isCancelled = ord.status === "cancelled";
                const isExpired = ord.status === "expired" || (ord.status === "pending" && left <= 0);
                const canConfirmNormal = ord.status === "pending" && left > 0;
                const canRecoverExpired =
                  (ord.status === "pending" || ord.status === "expired") &&
                  left <= 0 &&
                  Boolean(ord.has_reserved_numbers);

                return (
                  <tr key={ord.id} className="hover:bg-white/[0.02] transition">
                    <td className="p-3 font-mono text-[11px]">
                      <span className="text-zinc-200 font-semibold">#{ord.public_token.slice(0, 8)}</span>
                    </td>
                    <td className="p-3">
                      <div className="font-semibold text-zinc-100">{ord.buyer_name}</div>
                      <a
                        href={`https://wa.me/55${ord.buyer_phone}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-emerald-400 hover:underline flex items-center gap-1 mt-0.5"
                      >
                        📱 {ord.buyer_phone}
                      </a>
                    </td>
                    <td className="p-3">
                      <div className="max-w-[200px] flex flex-wrap gap-1">
                        {ord.numbers.map((n) => (
                          <span
                            key={n}
                            className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-mono text-zinc-200 font-semibold"
                          >
                            {padRaffleNumber(n, totalNumbers)}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="p-3 font-semibold text-emerald-300">
                      {formatBRL(ord.total_cents)}
                    </td>
                    <td className="p-3 font-mono text-[11px]">
                      {isPaid ? (
                        <span className="text-zinc-500">Concluído</span>
                      ) : isCancelled ? (
                        <span className="text-zinc-500">Cancelado</span>
                      ) : isExpired ? (
                        <span className="text-rose-400 font-semibold">Expirado</span>
                      ) : (
                        <span className="text-amber-300 font-semibold">
                          {formatCountdown(left)}
                        </span>
                      )}
                    </td>
                    <td className="p-3">
                      {isPaid ? (
                        <span className="rounded-full bg-emerald-950/60 border border-emerald-800 px-2.5 py-1 text-[10px] font-semibold text-emerald-300">
                          Pago
                        </span>
                      ) : isCancelled ? (
                        <span className="rounded-full bg-zinc-800 border border-zinc-700 px-2.5 py-1 text-[10px] font-semibold text-zinc-400">
                          Cancelado
                        </span>
                      ) : isExpired ? (
                        <span className="rounded-full bg-rose-950/60 border border-rose-800 px-2.5 py-1 text-[10px] font-semibold text-rose-300">
                          Expirado
                        </span>
                      ) : (
                        <span className="rounded-full bg-amber-950/60 border border-amber-800 px-2.5 py-1 text-[10px] font-semibold text-amber-300">
                          Aguardando
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-right">
                      {canConfirmNormal && (
                        <button
                          type="button"
                          onClick={() => setPendingConfirm({ order: ord, force: false })}
                          disabled={actionLoading === ord.id}
                          className="rounded-xl border border-emerald-700 bg-emerald-600/30 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-600/50 transition disabled:opacity-50"
                        >
                          {actionLoading === ord.id ? "Confirmando..." : "Confirmar pagamento"}
                        </button>
                      )}
                      {canRecoverExpired && (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPendingConfirm({ order: ord, force: true })}
                            disabled={actionLoading === ord.id}
                            className="rounded-xl border border-emerald-700 bg-emerald-600/30 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-600/50 transition disabled:opacity-50"
                          >
                            Confirmar pedido vencido
                          </button>
                          <button
                            type="button"
                            onClick={() => releaseOrderNumbers(ord)}
                            disabled={actionLoading === ord.id}
                            className="rounded-xl border border-rose-700/60 bg-rose-950/40 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-900/50 transition disabled:opacity-50"
                          >
                            Liberar números
                          </button>
                        </div>
                      )}
                      {isPaid && (
                        <span className="text-[11px] text-zinc-500 italic">Confirmado</span>
                      )}
                      {isExpired && !canRecoverExpired && !isPaid && (
                        <span className="text-[11px] text-rose-500/80 italic">Expirado</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal de revisão explícita antes de confirmar pagamento (exibe total e todos os números) */}
      {pendingConfirm && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirmar recebimento do pedido"
            className="w-full max-w-md rounded-2xl border border-emerald-700/60 bg-zinc-950 p-5 space-y-4 shadow-2xl"
          >
            <div>
              <h3 className="text-lg font-bold text-white">
                Confirmar pagamento do pedido #{pendingConfirm.order.public_token.slice(0, 8)}
              </h3>
              <p className="text-xs text-zinc-400 mt-1">
                {pendingConfirm.force
                  ? "Este pedido passou do prazo de 24h. A confirmação só será aceita se todos os números originais ainda pertencerem a este pedido."
                  : "A confirmação dará baixa atômica no pedido, no pagamento e em todos os números vinculados."}
              </p>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-zinc-400">Comprador:</span>
                <span className="font-semibold text-zinc-100">{pendingConfirm.order.buyer_name}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-400">Total do pedido:</span>
                <span className="font-bold text-emerald-400 text-sm">
                  {formatBRL(pendingConfirm.order.total_cents)}
                </span>
              </div>
              <div>
                <span className="text-zinc-400 block mb-1">
                  Números envolvidos ({pendingConfirm.order.numbers.length}):
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {pendingConfirm.order.numbers.map((n) => (
                    <span
                      key={n}
                      className="rounded-md bg-emerald-950/60 border border-emerald-700/50 px-2 py-0.5 font-mono font-bold text-emerald-200"
                    >
                      {padRaffleNumber(n, totalNumbers)}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={actionLoading === pendingConfirm.order.id}
                onClick={() => setPendingConfirm(null)}
                className="rounded-xl border border-zinc-700 bg-white/5 px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/10"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={actionLoading === pendingConfirm.order.id}
                onClick={() => executeConfirmOrder(pendingConfirm.order, pendingConfirm.force)}
                className="rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-2 text-xs font-bold text-zinc-950 disabled:opacity-50 transition"
              >
                {actionLoading === pendingConfirm.order.id
                  ? "Confirmando..."
                  : `Confirmar recebimento (${formatBRL(pendingConfirm.order.total_cents)})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
