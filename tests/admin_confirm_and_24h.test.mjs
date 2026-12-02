import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { normalizePublicRaffleNumbers } from "../src/lib/raffles/public-numbers.ts";

describe("Normalização pública da regra de reserva 24h", () => {
  test("libera reserva cujo locked_until já expirou e preserva as demais", () => {
    const now = new Date("2026-12-02T14:00:00.000Z").getTime();

    const rows = [
      {
        number: 1,
        status: "reserved",
        locked_until: "2026-12-02T13:59:59.000Z", // expirada
        buyer_name: "Maria",
      },
      {
        number: 2,
        status: "reserved",
        locked_until: "2026-12-03T14:00:00.000Z", // ativa (+24h)
        buyer_name: "João",
      },
      {
        number: 3,
        status: "reserved",
        locked_until: null, // sem prazo definido ainda
        buyer_name: "Ana",
      },
      {
        number: 4,
        status: "paid",
        locked_until: "2026-12-01T00:00:00.000Z", // pago nunca libera
        buyer_name: "Carlos",
      },
      {
        number: 5,
        status: "free",
        locked_until: null,
        buyer_name: null,
      },
    ];

    const normalized = normalizePublicRaffleNumbers(rows, now);

    assert.deepEqual(normalized[0], {
      number: 1,
      status: "free",
      locked_until: null,
      buyer_name: null,
    });
    assert.deepEqual(normalized[1], rows[1]);
    assert.deepEqual(normalized[2], rows[2]);
    assert.deepEqual(normalized[3], rows[3]);
    assert.deepEqual(normalized[4], rows[4]);
  });
});
