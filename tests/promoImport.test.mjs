/**
 * Reading promo codes out of the ticketing system's export.
 *
 * The export is a sheet of fifteen columns and the app needs one of them,
 * so everything worth testing here is about what gets thrown away and what
 * must not be: a code is what a club is e-mailed and types into the shop,
 * and a code given to the wrong half of the clubs, or given to two clubs,
 * is not a cosmetic mistake.
 *
 *   npm run test:unit
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
  codeKind,
  csvRows,
  headerKey,
  importCodes,
  sharedStrings,
  sheetRows,
} from "../src/services/promoCodes.ts";

/** A sheet as the export writes one: inline strings, and gaps. */
const sheet = (rows) =>
  `<worksheet><sheetData>${rows
    .map(
      (cells, r) =>
        `<row r="${r + 1}">${Object.entries(cells)
          .map(
            ([col, value]) =>
              `<c t="inlineStr" r="${col}${r + 1}"><is><t xml:space="preserve">${value}</t></is></c>`
          )
          .join("")}</row>`
    )
    .join("")}</sheetData></worksheet>`;

describe("matching a header to a column", () => {
  test("the two exports spell the same column differently", () => {
    // CSV says Promo_name, the workbook says Promo name.
    assert.equal(headerKey("Promo_name"), "promoname");
    assert.equal(headerKey("Promo name"), "promoname");
    assert.equal(headerKey(" CODE "), "code");
  });
});

describe("which kind a code is", () => {
  test("read off the front of the code", () => {
    assert.equal(codeKind("ZSL_trening_HHZG6D"), "trening_ZSL");
    assert.equal(codeKind("WW_trening_Z82YG6"), "trening_WW");
  });

  test("not from anywhere in it", () => {
    // The tail is six random characters. Across a thousand codes, one of
    // them spelling ZSL or WW is expected rather than unlikely — matched
    // anywhere, codes for clubs without a ZSL number would have gone to
    // clubs with one.
    assert.equal(codeKind("WW_trening_ZSL123"), "trening_WW");
    assert.equal(codeKind("ZSL_trening_WW4K2X"), "trening_ZSL");
  });

  test("a code that says neither is not guessed at", () => {
    assert.equal(codeKind("trening_2627_ABC"), null);
    assert.equal(codeKind(""), null);
  });
});

describe("what gets kept", () => {
  const rows = [
    { code: "ZSL_trening_HHZG6D", promoname: "ZSL_trening_2627", skpid: "5244228", validto: "31/03/2027 23:59", productlimit: "50" },
    { code: "ZSL_trening_Z82YG6", promoname: "ZSL_trening_2627", skpid: "5244229", validto: "31/03/2027 23:59", productlimit: "50" },
  ];

  test("the code and its kind, and nothing else", () => {
    const { codes } = importCodes(rows);
    assert.deepEqual(codes, [
      { Code: "ZSL_trening_HHZG6D", Promo_name: "trening_ZSL" },
      { Code: "ZSL_trening_Z82YG6", Promo_name: "trening_ZSL" },
    ]);
    // Every other column of the export stays in the file it came in: the
    // resort document is read on every booking.
    assert.deepEqual(Object.keys(codes[0]), ["Code", "Promo_name"]);
  });

  test("the code is kept whole, prefix and all", () => {
    // It is what the club is e-mailed and types into the shop.
    assert.equal(importCodes(rows).codes[0].Code, "ZSL_trening_HHZG6D");
  });

  test("a kind the file states outright wins over the code's prefix", () => {
    // Which is the CSV this screen used to take: its Promo_name already is
    // one of the two kinds.
    const csv = [{ code: "A-1", promoname: "trening_WW" }];
    assert.equal(importCodes(csv).codes[0].Promo_name, "trening_WW");
  });

  test("rows with no code, and codes of no kind, are left out and counted", () => {
    const messy = [
      { code: "", promoname: "ZSL_trening_2627" },
      { code: "   ", promoname: "ZSL_trening_2627" },
      { code: "trening_nejake_X", promoname: "" },
      { code: "ZSL_trening_OK1", promoname: "" },
    ];
    const r = importCodes(messy);
    assert.equal(r.codes.length, 1);
    assert.equal(r.blank, 2);
    assert.equal(r.unknownKind, 1);
    assert.equal(r.rows, 4);
  });

  test("the same code twice in one file is added once", () => {
    const twice = [
      { code: "ZSL_trening_A", promoname: "" },
      { code: "zsl_trening_a", promoname: "" },
    ];
    const r = importCodes(twice);
    assert.equal(r.codes.length, 1);
    assert.equal(r.duplicate, 1);
  });

  test("a code the resort already has is not added again", () => {
    // Uploading the same export twice is an ordinary mistake, and the pile
    // is a plain array — nothing else would stop it. A booking would then
    // hand one code to two clubs.
    const r = importCodes(rows, ["ZSL_trening_HHZG6D"]);
    assert.equal(r.codes.length, 1);
    assert.equal(r.known, 1);
    assert.equal(r.codes[0].Code, "ZSL_trening_Z82YG6");
  });

  test("a file without a Code column says so instead of adding nothing", () => {
    const r = importCodes([{ skpid: "1", promoname: "ZSL_trening_2627" }]);
    assert.equal(r.codes.length, 0);
    assert.match(r.problem, /Code/);
  });

  test("an empty file says so too", () => {
    assert.match(importCodes([]).problem, /prázdny/);
  });
});

describe("reading a workbook sheet", () => {
  test("the export's own shape: headers, then rows with gaps", () => {
    // Taken from ZSL_trening_2627.xlsx — the row has no D, E or H.
    const xml = sheet([
      { A: "Skp ID", B: "Promo name", C: "Code", F: "Valid to", J: "Active" },
      { A: "5244228", B: "ZSL_trening_2627", C: "ZSL_trening_Z82YG6", F: "31/03/2027 23:59", J: "Yes" },
    ]);
    assert.deepEqual(sheetRows(xml), [
      {
        skpid: "5244228",
        promoname: "ZSL_trening_2627",
        code: "ZSL_trening_Z82YG6",
        validto: "31/03/2027 23:59",
        active: "Yes",
      },
    ]);
  });

  test("a cell is read by its own column letter, not by counting", () => {
    // A sheet leaves out empty cells. Counted, every value after a gap
    // lands in the wrong column — and the one that matters is Code.
    const xml = sheet([
      { A: "Skp ID", B: "Promo name", C: "Code" },
      { A: "1", C: "ZSL_trening_ONLY" }, // no B
    ]);
    assert.equal(sheetRows(xml)[0].code, "ZSL_trening_ONLY");
    assert.equal(sheetRows(xml)[0].promoname, "");
  });

  test("shared strings are followed where a cell uses them", () => {
    const table = sharedStrings(
      "<sst><si><t>Code</t></si><si><t>ZSL_trening_SHARED</t></si></sst>"
    );
    const xml =
      '<worksheet><sheetData>' +
      '<row r="1"><c t="s" r="A1"><v>0</v></c></row>' +
      '<row r="2"><c t="s" r="A2"><v>1</v></c></row>' +
      "</sheetData></worksheet>";
    assert.deepEqual(sheetRows(xml, table), [{ code: "ZSL_trening_SHARED" }]);
  });

  test("a code split across styled runs comes back in one piece", () => {
    const table = sharedStrings(
      "<sst><si><r><t>ZSL_</t></r><r><t>trening_RUN</t></r></si></sst>"
    );
    assert.deepEqual(table, ["ZSL_trening_RUN"]);
  });

  test("an empty sheet is no rows rather than a throw", () => {
    assert.deepEqual(sheetRows("<worksheet><sheetData/></worksheet>"), []);
  });
});

describe("reading a CSV", () => {
  test("a header and two rows", () => {
    const rows = csvRows("Code,Promo_name\nA-1,trening_ZSL\nA-2,trening_WW\n");
    assert.deepEqual(rows, [
      { code: "A-1", promoname: "trening_ZSL" },
      { code: "A-2", promoname: "trening_WW" },
    ]);
  });

  test("a quoted comma does not shift the row one column left", () => {
    // Which is what splitting on every comma did: the Code column then held
    // half of whatever the quoted field was.
    const rows = csvRows('Promo_name,Code\n"ZSL, 26/27",ZSL_trening_Q1\n');
    assert.equal(rows[0].code, "ZSL_trening_Q1");
    assert.equal(rows[0].promoname, "ZSL, 26/27");
  });

  test("a byte-order mark does not become part of the first header", () => {
    const rows = csvRows("﻿Code,Promo_name\nA-1,trening_ZSL\n");
    assert.equal(rows[0].code, "A-1");
  });

  test("semicolons separate too, as Excel writes them here", () => {
    const rows = csvRows("Code;Promo_name\nA-1;trening_ZSL\n");
    assert.equal(rows[0].promoname, "trening_ZSL");
  });
});
