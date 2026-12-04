/**
 * Lector CSV (RFC 4180) acotado: detecta separador «,» o «;», admite comillas,
 * saltos de línea entre comillas y BOM. No interpreta fórmulas ni ejecuta nada.
 */
export class CsvError extends Error {}

export function detectSeparator(headerLine: string): "," | ";" {
  const semis = (headerLine.match(/;/g) ?? []).length;
  const commas = (headerLine.match(/,/g) ?? []).length;
  return semis > commas ? ";" : ",";
}

export function parseCsv(text: string, opts: { maxRows: number; maxField?: number }): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = detectSeparator(firstLine);
  const maxField = opts.maxField ?? 1000;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field === "") inQuotes = true;
    else if (ch === sep) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
      if (rows.length > opts.maxRows + 1) throw new CsvError(`El archivo supera el máximo de ${opts.maxRows} filas`);
    } else field += ch;
    if (field.length > maxField) throw new CsvError(`Un campo supera ${maxField} caracteres`);
  }
  if (inQuotes) throw new CsvError("Comillas sin cerrar en el archivo");
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  if (rows.length > opts.maxRows + 1) throw new CsvError(`El archivo supera el máximo de ${opts.maxRows} filas`);
  return rows;
}

/** Neutraliza celdas que una hoja de cálculo interpretaría como fórmula. */
export function neutralizeCell(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

export function toCsv(rows: (string | number | null | undefined)[][], sep = ";"): string {
  const esc = (v: string | number | null | undefined) => {
    const s = neutralizeCell(v === null || v === undefined ? "" : String(v));
    return `"${s.replace(/"/g, '""')}"`;
  };
  return "﻿" + rows.map((r) => r.map(esc).join(sep)).join("\r\n") + "\r\n";
}
