export type PublicAvailabilityStatus = "free" | "reserved" | "paid";

export type PublicRaffleNumberInput = {
  number: number;
  status: string;
  locked_until?: string | null;
  [key: string]: unknown;
};

export type PublicRaffleNumber = {
  number: number;
  status: PublicAvailabilityStatus;
};

/**
 * Entrega estritamente { number, status } para a grade pública do SaaS.
 * - Normaliza reservas vencidas (caso locked_until venha na entrada) ou estados
 *   expired/cancelled para "free".
 * - Descarta qualquer outro atributo (locked_until, buyer_name, buyer_phone, order_id).
 */
export function normalizePublicRaffleNumbers(
  rows: PublicRaffleNumberInput[],
  nowMs: number = Date.now()
): PublicRaffleNumber[] {
  return rows.map((row) => {
    const rawStatus = String(row.status ?? "free");
    let status: PublicAvailabilityStatus =
      rawStatus === "paid"
        ? "paid"
        : rawStatus === "reserved"
        ? "reserved"
        : "free";

    if (status === "reserved" && row.locked_until != null) {
      const lockedTs = new Date(String(row.locked_until)).getTime();
      if (Number.isFinite(lockedTs) && lockedTs <= nowMs) {
        status = "free";
      }
    }

    return {
      number: Number(row.number),
      status,
    };
  });
}
