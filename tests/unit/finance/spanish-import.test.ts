import { describe, expect, it } from "vitest";

import { detectDecimalStyle, importLedgerCsv, parseAmountMinor, parseLedgerDate, parseMoneyInput } from "@/modules/money";

// Synthetic data only: invented residents and rooms, no real bank or account.
const run = (csv: string) => importLedgerCsv({ csv, currency: "EUR", tenancyId: "t", source: "bank_import", newId: () => "x" });
const credits = (csv: string) => run(csv).rows.map((r) => [r.row, r.receivedOn, r.amountMinor, r.reference]);

describe("manual money fields", () => {
  it("accept English and Spanish decimals", () => {
    const ok = (s: string) => parseMoneyInput(s);
    expect(ok("650")).toEqual({ ok: true, minor: 65000 });
    expect(ok("650.00")).toEqual({ ok: true, minor: 65000 });
    expect(ok("650,00")).toEqual({ ok: true, minor: 65000 });
    expect(ok("1.234,56")).toEqual({ ok: true, minor: 123456 });
    expect(ok("1,234.56")).toEqual({ ok: true, minor: 123456 });
    expect(ok("1 234,56")).toEqual({ ok: true, minor: 123456 });
    expect(ok("1\u00a0234,56")).toEqual({ ok: true, minor: 123456 });
    expect(ok("$650.5")).toEqual({ ok: true, minor: 65050 });
    expect(ok("650,00 €")).toEqual({ ok: true, minor: 65000 });
  });

  it("refuse an amount that reads two ways instead of guessing", () => {
    expect(parseMoneyInput("1.234")).toEqual({ ok: false, reason: "ambiguous" });
    expect(parseMoneyInput("1,234")).toEqual({ ok: false, reason: "ambiguous" });
    expect(parseMoneyInput("650.123")).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("refuse malformed, zero and negative amounts", () => {
    for (const s of ["abc", "1.234.56", "1,23,456.00", "12.34,56", "1 2 3", "1.234,5.6", "0", "-650,00", "650.", ",50"]) {
      expect(parseMoneyInput(s), s).toEqual({ ok: false, reason: "invalid" });
    }
  });
});

describe("amount parsing with a file's decimal style", () => {
  it("reads unambiguous values in their only style and resolves ambiguous ones only with a style", () => {
    expect(parseAmountMinor("-12,50")).toBe(-1250);
    expect(parseAmountMinor("+750,00 €")).toBe(75000);
    expect(parseAmountMinor("750,00 EUR")).toBe(75000);
    expect(parseAmountMinor("1.234")).toBeNull();
    expect(parseAmountMinor("1.234", "comma")).toBe(123400);
    expect(parseAmountMinor("1.234", "dot")).toBeNull();
    expect(parseAmountMinor("1,234", "dot")).toBe(123400);
    // A value that contradicts the file's style is refused, not reinterpreted.
    expect(parseAmountMinor("1.234,56", "dot")).toBeNull();
    expect(parseAmountMinor("1,234.56", "comma")).toBeNull();
  });

  it("detects the style only when the unambiguous values agree", () => {
    expect(detectDecimalStyle(["650", "750,00", "1.234,56"])).toBe("comma");
    expect(detectDecimalStyle(["650", "750.00"])).toBe("dot");
    expect(detectDecimalStyle(["650", "1.234"])).toBeNull();
    expect(detectDecimalStyle(["750,00", "650.00"])).toBe("conflict");
  });

  it("accepts Spanish date formats", () => {
    expect(parseLedgerDate("05-11-2026")).toBe("2026-11-05");
    expect(parseLedgerDate("5.11.2026")).toBe("2026-11-05");
    expect(parseLedgerDate("05/11/2026")).toBe("2026-11-05");
    expect(parseLedgerDate("05-11/2026")).toBeNull();
    expect(parseLedgerDate("31.02.2026")).toBeNull();
  });
});

describe("Spanish bank export import", () => {
  const spanish = [
    "Cuenta;Resident A - Room 3",
    "Fecha de exportación;05/12/2026",
    "Periodo;01/11/2026 - 30/11/2026",
    "Fecha;Fecha valor;Concepto;Importe;Saldo",
    "03/11/2026;04/11/2026;Transferencia Resident A Room 3;750,00;1.750,00",
    "05-11-2026;06-11-2026;Recibo luz;-12,50;1.737,50",
    "10.11.2026;11.11.2026;Transferencia Resident B Room 4;1.234,56;2.972,06",
    "15/11/2026;16/11/2026;Bizum Resident C;+650,00 €;3.622,06",
    "20/11/2026;21/11/2026;Transferencia Resident D;1.234;4.856,06",
    "25/11/2026;26/11/2026;Transferencia Resident E;1\u00a0100,00;5.956,06",
  ].join("\r\n");

  it("finds the header below account lines, uses the value date and reads comma decimals", () => {
    const r = run(spanish);
    expect(credits(spanish)).toEqual([
      [1, "2026-11-04", 75000, "Transferencia Resident A Room 3"],
      [3, "2026-11-11", 123456, "Transferencia Resident B Room 4"],
      [4, "2026-11-16", 65000, "Bizum Resident C"],
      // Ambiguous on its own, but the rest of the file settles comma decimals.
      [5, "2026-11-21", 123400, "Transferencia Resident D"],
      [6, "2026-11-26", 110000, "Transferencia Resident E"],
    ]);
    expect(r.issues.map((i) => [i.row, i.code])).toEqual([[2, "debit_ignored"]]);
    expect(r.totals).toEqual({ rows: 6, accepted: 5, ignored: 1, needsDecision: 0, amountMinor: 75000 + 123456 + 65000 + 123400 + 110000 });
  });

  it("matches accented headers, a credit column and tab or comma delimiters", () => {
    const accented = ["Fecha operación;Fecha valor;Descripción;Importe (EUR)", "01.11.2026;02.11.2026;Resident A Room 3;750,00"].join("\n");
    expect(credits(accented)).toEqual([[1, "2026-11-02", 75000, "Resident A Room 3"]]);
    const creditColumn = ["F. Valor;Concepto;Cargo;Abono", "02/11/2026;Resident A;;750,00"].join("\n");
    expect(credits(creditColumn)).toEqual([[1, "2026-11-02", 75000, "Resident A"]]);
    const tabs = ["Fecha\tConcepto\tImporte", "02/11/2026\tResident A\t1.234,56"].join("\n");
    expect(credits(tabs)).toEqual([[1, "2026-11-02", 123456, "Resident A"]]);
    // A comma inside a semicolon header does not make it a comma file.
    const commaInHeader = ["Fecha valor;Concepto, detalle;Importe", "02/11/2026;Resident A, Room 3;750,00"].join("\n");
    expect(credits(commaInHeader)).toEqual([[1, "2026-11-02", 75000, "Resident A, Room 3"]]);
    const quotedComma =["Fecha,Concepto,Importe", '02/11/2026,Resident A,"750,00"'].join("\n");
    expect(credits(quotedComma)).toEqual([[1, "2026-11-02", 75000, "Resident A"]]);
  });

  it("rejects an ambiguous amount when the file does not settle the decimal style", () => {
    const unsettled = ["Fecha;Concepto;Importe", "01/11/2026;Resident A;650", "02/11/2026;Resident B;1.234"].join("\n");
    const r = run(unsettled);
    expect(r.rows.map((x) => x.amountMinor)).toEqual([65000]);
    expect(r.issues.map((i) => [i.row, i.code])).toEqual([[2, "invalid_amount"]]);
    expect(r.issues[0]?.message).toMatch(/could be read two ways/);
    // Conflicting evidence (independent review): the file is not read at all.
    const mixed = ["Fecha;Concepto;Importe", "01/11/2026;A;750,00", "02/11/2026;B;650.00", "03/11/2026;C;1.234"].join("\n");
    expect(run(mixed).rows).toEqual([]);
    expect(run(mixed).issues.map((i) => [i.row, i.code])).toEqual([[1, "invalid_amount"], [2, "invalid_amount"], [3, "invalid_amount"]]);
  });

  it("still reads English files the same way, and an English file settles dot decimals", () => {
    const english = ["Date,Description,Amount", "02/02/2026,RENT,650.00", '03/02/2026,RENT,"1,300"', "04/02/2026,RENT,1.234"].join("\n");
    const r = run(english);
    expect(r.rows.map((x) => [x.receivedOn, x.amountMinor])).toEqual([["2026-02-02", 65000], ["2026-02-03", 130000]]);
    expect(r.issues.map((i) => [i.row, i.code])).toEqual([[3, "invalid_amount"]]);
    // With no cents anywhere, "1,300" could be 1.3 or 1300: reported, not guessed.
    expect(run(["Date,Description,Amount", '03/02/2026,RENT,"1,300"'].join("\n")).issues.map((i) => i.code)).toEqual(["invalid_amount"]);
  });

  it("does not take a header from beyond the first 15 rows", () => {
    const deep = [...Array.from({ length: 15 }, (_, i) => `Info ${i};x`), "Fecha;Concepto;Importe", "01/11/2026;A;750,00"].join("\n");
    expect(run(deep).issues[0]?.code).toBe("missing_column");
  });
});

describe("export decoding", () => {
  it("windows-1252 bytes are not valid UTF-8, so the browser falls back", () => {
    const bytes = new Uint8Array([...new TextEncoder().encode("Fecha operaci"), 0xf3, ...new TextEncoder().encode("n;Importe")]);
    expect(() => new TextDecoder("utf-8", { fatal: true }).decode(bytes)).toThrow();
    const text = new TextDecoder("windows-1252").decode(bytes);
    expect(text).toBe("Fecha operación;Importe");
  });
});

/** Independent review of TRI-006 (5 December 2026): each reproduced input stays fixed. */
describe("review regressions", () => {
  const run = (csv: string, currency = "EUR") => importLedgerCsv({ csv, currency, tenancyId: null, source: "bank_import", newId: () => "id" });

  it("a row with an unquoted separator is reported, never read as a shifted amount", () => {
    // A broken first row: the header can't be confirmed, so the file is refused (loudly).
    const a = run("Fecha;Concepto;Importe\n03/11/2026;Alquiler piso;2;650,00");
    expect(a.rows).toEqual([]);
    expect(a.issues.length).toBeGreaterThan(0);
    // A broken later row: reported and skipped; the good rows are read.
    const a2 = run("Fecha;Concepto;Importe\n02/11/2026;Alquiler;650,00\n03/11/2026;Alquiler piso;2;650,00");
    expect(a2.rows.map((x) => x.amountMinor)).toEqual([65000]);
    expect(a2.issues[0]).toMatchObject({ row: 2, code: "column_mismatch" });
    const b = run("Fecha,Concepto,Importe\n02/02/2026,Alquiler,650,50");
    expect(b.rows).toEqual([]);
    const c = run("Fecha,Concepto,Importe\n03/02/2026,A,2.345.678,00\n04/02/2026,B,1.234,56");
    expect(c.rows).toEqual([]);
    expect(c.issues.length).toBeGreaterThan(0); // refused: nothing read, never 1.234,56 as 1.234,00
    const d = run("Date,Description,Amount\n03/02/2026,Rent,1,234.56", "AUD");
    expect(d.rows).toEqual([]);
  });

  it("a summary block above the movements refuses the file instead of inventing a payment", () => {
    const r = run("Resumen del periodo\nFecha inicio;Fecha fin;Importe inicial;Importe final\n01/11/2026;30/11/2026;1.000,00;1.650,00\nFecha operación;Fecha valor;Concepto;Importe;Saldo\n02/11/2026;03/11/2026;Alquiler noviembre;650,00;1.650,00");
    expect(r.rows).toEqual([]);
    expect(r.issues[0]).toMatchObject({ code: "ambiguous_header" });
  });

  it("an account line with a date and a comma is not taken as the header", () => {
    const r = run("Movimientos de la cuenta desde fecha 01/11/2026, importe en EUR\nCuenta;ES12\nFecha;Concepto;Importe;Saldo\n02/11/2026;Alquiler;650,00;1.234,56");
    expect(r.rows.map((x) => [x.receivedOn, x.amountMinor])).toEqual([["2026-11-02", 65000]]);
  });

  it("whole-dollar amounts in AUD files read as before; EUR stays strict", () => {
    const csv = 'Date,Description,Amount\n01/02/2026,Rent,"$1,200"\n15/02/2026,Rent,"$1,200"';
    expect(run(csv, "AUD").rows.map((x) => x.amountMinor)).toEqual([120000, 120000]);
    expect(run(csv.replaceAll("$", "€"), "EUR").rows).toEqual([]);
  });

  it("a file mixing amount styles is not read", () => {
    const r = run('Fecha;Concepto;Importe\n01/11/2026;A;"1,50"\n02/11/2026;B;"2,000.00"');
    expect(r.rows).toEqual([]);
  });

  it("a thousands group never starts with zero", () => {
    expect(parseAmountMinor("0.123", "comma")).toBeNull();
    expect(parseMoneyInput("0.123")).toMatchObject({ ok: false });
  });
});

describe("legitimate rows with empty trailing values", () => {
  const run = (csv: string, currency = "EUR") => importLedgerCsv({ csv, currency, tenancyId: null, source: "bank_import", newId: () => "id" });
  it("a row whose last column is empty, and exports that end every line with a delimiter, are read", () => {
    const a = run('Date,Description,Amount,Transaction ID\n01/02/2026,Rent,"2,400.00",TX-1\n01/03/2026,Rent,"2,400.00",', "AUD");
    expect(a.rows.map((x) => x.amountMinor)).toEqual([240000, 240000]);
    const b = run("Fecha;Concepto;Importe;\n02/11/2026;Alquiler;650,00;\n03/11/2026;Alquiler;650,00;");
    expect(b.rows.map((x) => x.amountMinor)).toEqual([65000, 65000]);
  });
  it("a row with fewer cells than the header is still refused", () => {
    const r = run("Fecha;Concepto;Importe;Saldo\n02/11/2026;Alquiler;650,00;1.000,00\n03/11/2026;650,00");
    expect(r.rows.map((x) => x.amountMinor)).toEqual([65000]);
    expect(r.issues[0]).toMatchObject({ row: 2, code: "column_mismatch" });
  });
});

/** Independent re-review of 3908464: shifted rows whose last value is empty. */
describe("re-review regressions", () => {
  const run = (csv: string, currency = "EUR") => importLedgerCsv({ csv, currency, tenancyId: null, source: "bank_import", newId: () => "id" });
  it("a shifted row with an empty last column is refused, not read at a fraction of its value", () => {
    const a = run("Date,Description,Amount,Transaction ID\n01/02/2026,Rent,650.00,TX1\n01/03/2026,Rent,1,200.00,", "USD");
    expect(a.rows.map((x) => x.amountMinor)).toEqual([65000]);
    expect(a.issues[0]).toMatchObject({ row: 2, code: "column_mismatch" });
    const b = run("Fecha;Concepto;Importe;Referencia\n02/11/2026;Alquiler;650,00;R1\n03/11/2026;Alquiler piso;2;650,00;");
    expect(b.rows.map((x) => x.amountMinor)).toEqual([65000]);
    expect(b.issues[0]).toMatchObject({ row: 2, code: "column_mismatch" });
  });
  it("data lines ending with a delimiter the header lacks are read only when every data line does", () => {
    expect(run("Fecha;Concepto;Importe\n02/11/2026;A;650,00;\n03/11/2026;B;650,00;").rows.map((x) => x.amountMinor)).toEqual([65000, 65000]);
    const mixed = run("Fecha;Concepto;Importe\n02/11/2026;A;650,00\n03/11/2026;B;2;650,00");
    expect(mixed.rows.map((x) => x.amountMinor)).toEqual([65000]);
    expect(mixed.issues[0]).toMatchObject({ row: 2, code: "column_mismatch" });
  });
  it("a broken first data row gets a message about that row, not about missing columns", () => {
    const r = run("Fecha;Concepto;Importe\n03/11/2026;Alquiler piso;2;650,00\n04/11/2026;B;650,00");
    expect(r.rows).toEqual([]);
    expect(r.issues[0]).toMatchObject({ row: 1, code: "column_mismatch" });
  });
});
