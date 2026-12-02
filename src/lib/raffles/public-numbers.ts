export type PublicRaffleNumberRow = {
  number: number;
  status: string;
  locked_until: string | null;
  buyer_name: string | null;
};

/**
 * Normaliza reservas com prazo de 24h já expirado para status "free" na leitura pública,
 * garantindo que cotas vencidas voltem a ficar disponíveis mesmo antes da execução do cron.
 */
export function normalizePublicRaffleNumbers<T extends PublicRaffleNumberRow>(
  rows: T[],
  nowMs: number = Date.now()
): T[] {
  return rows.map((row) => {
    if (row.status === "reserved" && row.locked_until !== null) {
      const lockedTs = new Date(row.locked_until).getTime();
      if (Number.isFinite(lockedTs) && lockedTs <= nowMs) {
        return {
          ...row,
          status: "free",
          locked_until: null,
          buyer_name: null,
        };
      }
    }
    return row;
  });
}
