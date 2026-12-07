import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { normalizePublicRaffleNumbers } from "../src/lib/raffles/public-numbers.ts";
import { formatBRL, padRaffleNumber, parseBRLToCents } from "../src/lib/raffles/money.ts";

describe("Grade pública SaaS — somente número e estado de disponibilidade", () => {
  test("entrega exclusivamente { number, status } e libera reservas expiradas", () => {
    const now = new Date("2026-12-07T14:00:00.000Z").getTime();

    const rows = [
      {
        number: 1,
        status: "reserved",
        locked_until: "2026-12-07T13:59:59.000Z", // expirada
        buyer_name: "Comprador Ficticio A",
        buyer_phone: "11999990001",
        order_id: "ord-ficticio-1",
      },
      {
        number: 2,
        status: "reserved",
        locked_until: "2026-12-08T14:00:00.000Z", // ativa (+24h)
        buyer_name: "Comprador Ficticio B",
        buyer_phone: "11999990002",
        order_id: "ord-ficticio-2",
      },
      {
        number: 3,
        status: "paid",
        locked_until: null,
        buyer_name: "Comprador Ficticio C",
        buyer_phone: "11999990003",
        order_id: "ord-ficticio-3",
      },
      {
        number: 4,
        status: "free",
        locked_until: null,
      },
    ];

    const normalized = normalizePublicRaffleNumbers(rows, now);

    assert.deepEqual(normalized, [
      { number: 1, status: "free" },
      { number: 2, status: "reserved" },
      { number: 3, status: "paid" },
      { number: 4, status: "free" },
    ]);

    for (const item of normalized) {
      assert.deepEqual(Object.keys(item), ["number", "status"]);
    }
  });

  test("formatação monetária e numeração suportam 50, 100, 500 e 1.000 números", () => {
    assert.equal(parseBRLToCents("25,00"), 2500);
    assert.equal(parseBRLToCents("10.50"), 1050);
    assert.equal(parseBRLToCents("1.250,00"), 125000);
    assert.ok(formatBRL(2500).includes("25,00"));

    assert.equal(padRaffleNumber(1, 50), "01");
    assert.equal(padRaffleNumber(50, 50), "50");
    assert.equal(padRaffleNumber(1, 100), "001");
    assert.equal(padRaffleNumber(100, 100), "100");
    assert.equal(padRaffleNumber(1, 500), "001");
    assert.equal(padRaffleNumber(500, 500), "500");
    assert.equal(padRaffleNumber(1, 1000), "0001");
    assert.equal(padRaffleNumber(1000, 1000), "1000");
  });
});
