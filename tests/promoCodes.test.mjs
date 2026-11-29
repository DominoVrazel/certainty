/**
 * The promo-code pile and whether a resort hands it out.
 *
 *   npm run test:unit
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
  LOW_STOCK,
  PROMO_WW,
  PROMO_ZSL,
  promoSendingOn,
  promoStock,
  promoStockWarning,
  promoRedeemUrl,
  promoRedeemWarning,
  codesLabel,
} from "../src/services/promoCodes.ts";

const codes = (zsl, ww) => ({
  promocodes: [
    ...Array.from({ length: zsl }, (_, i) => ({
      Code: `Z${i}`,
      Promo_name: PROMO_ZSL,
    })),
    ...Array.from({ length: ww }, (_, i) => ({
      Code: `W${i}`,
      Promo_name: PROMO_WW,
    })),
  ],
});

describe("whether a resort sends codes", () => {
  test("a resort that never saw the setting still sends", () => {
    // Every resort predates it, and Bachledka has been sending all along.
    assert.equal(promoSendingOn({}), true);
    assert.equal(promoSendingOn(null), true);
  });

  test("off only when it is actually off", () => {
    assert.equal(promoSendingOn({ promoCodesEnabled: false }), false);
    assert.equal(promoSendingOn({ promoCodesEnabled: true }), true);
  });
});

describe("counting the pile", () => {
  test("the two kinds are counted apart", () => {
    assert.deepEqual(promoStock(codes(7, 3)), { zsl: 7, ww: 3, total: 10 });
  });

  test("a resort with no codes at all", () => {
    assert.deepEqual(promoStock({}), { zsl: 0, ww: 0, total: 0 });
  });

  test("rubbish in the array is not counted", () => {
    const data = { promocodes: [null, "x", { Promo_name: "nieco_ine" }] };
    assert.deepEqual(promoStock(data), { zsl: 0, ww: 0, total: 0 });
  });
});

describe("what the administrator is told", () => {
  const stock = (zsl, ww) => promoStock(codes(zsl, ww));

  test("nothing, when there is plenty of both", () => {
    assert.equal(promoStockWarning(stock(20, 20), true), null);
  });

  test("nothing at all when the resort does not send codes", () => {
    // Jasná is not short of codes; it does not hand them out.
    assert.equal(promoStockWarning(stock(0, 0), false), null);
  });

  test("an empty pile says the clubs will get nothing", () => {
    assert.match(promoStockWarning(stock(0, 0), true), /Žiadne kódy\./);
  });

  test("one kind empty names that kind", () => {
    const only = promoStockWarning(stock(10, 0), true);
    assert.match(only, /bez ZSL čísla/);
    assert.doesNotMatch(only, /so ZSL číslom/);
  });

  test("running low is worth saying before it is empty", () => {
    assert.equal(promoStockWarning(stock(LOW_STOCK, LOW_STOCK), true), null);
    assert.match(
      promoStockWarning(stock(LOW_STOCK - 1, 50), true),
      /Zostáva málo/
    );
  });
});

describe("where the codes are spent", () => {
  test("the resort's own address, when it has one", () => {
    assert.equal(
      promoRedeemUrl({ promoRedeemUrl: " https://shop.example.sk/promo " }),
      "https://shop.example.sk/promo"
    );
  });

  test("anything that is not a web address counts as none", () => {
    // Hiding the link beats putting a broken one in a club's inbox.
    assert.equal(promoRedeemUrl({ promoRedeemUrl: "shop.example.sk" }), "");
    assert.equal(promoRedeemUrl({ promoRedeemUrl: "" }), "");
    assert.equal(promoRedeemUrl({}), "");
  });

  test("a resort sending codes with nowhere to spend them is told", () => {
    assert.match(promoRedeemWarning("", true), /neukáže, kde kód uplatniť/);
    assert.equal(promoRedeemWarning("https://shop.example.sk", true), null);
    // Not sending any: there is nothing to link to.
    assert.equal(promoRedeemWarning("", false), null);
  });
});

describe("counting codes in Slovak", () => {
  test("one, a few, and many each take their own form", () => {
    assert.equal(codesLabel(1), "1 kód");
    assert.equal(codesLabel(3), "3 kódy");
    assert.equal(codesLabel(5), "5 kódov");
    assert.equal(codesLabel(0), "0 kódov");
  });

  test("thousands are grouped the way the rest of the admin shows numbers", () => {
    assert.match(codesLabel(1303), /^1\s?303 kódov$/);
  });
});
