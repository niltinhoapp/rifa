export function formatBRL(cents: number): string {
  return (Number(cents ?? 0) / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

export function parseBRLToCents(input: string | number): number {
  if (typeof input === "number") {
    return Number.isFinite(input) && input > 0 ? Math.round(input * 100) : 0;
  }

  const raw = String(input ?? "")
    .replace(/[R$\s]/gi, "")
    .trim();

  if (!raw) return 0;

  let normalized = raw;
  if (raw.includes(",")) {
    normalized = raw.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) {
    normalized = raw.replace(/\./g, "");
  }

  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 100);
}

export function padRaffleNumber(n: number, total: number = 100): string {
  const digits = Math.max(2, String(Math.max(1, total)).length);
  return String(n).padStart(digits, "0");
}
