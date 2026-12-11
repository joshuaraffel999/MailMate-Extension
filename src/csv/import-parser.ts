// Local CSV parsing (RFC 4180 quoting). Nothing is uploaded anywhere.

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const src = text.replace(/^﻿/, '');

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',' || c === ';' || c === '\t') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

export interface CsvTable {
  headers: string[];
  rows: string[][];
  /** True when the first row looked like a header row. */
  hasHeader: boolean;
  /** Suggested column index holding email addresses, or -1. */
  emailColumn: number;
  /** Suggested column with the (first or full) name, or -1. */
  nameColumn: number;
  /** Suggested last-name column, only when a separate first-name column exists, or -1. */
  lastNameColumn: number;
}

const FIRST_NAME_H = /^(first[\s_-]*name|given[\s_-]*name|fname|forename|vorname|pr[ée]nom)$/i;
const FULL_NAME_H = /^(full[\s_-]*name|name|names|contact([\s_-]*name)?|recipient([\s_-]*name)?|person|display[\s_-]*name)$/i;
const LAST_NAME_H = /^(last[\s_-]*name|surname|family[\s_-]*name|lname|nachname|nom)$/i;

/** Name columns from the headers: a first-name column (with its last-name partner) or a full-name one. */
function findNameColumns(headers: string[]): { nameColumn: number; lastNameColumn: number } {
  const first = headers.findIndex((h) => FIRST_NAME_H.test(h.trim()));
  if (first >= 0) return { nameColumn: first, lastNameColumn: headers.findIndex((h) => LAST_NAME_H.test(h.trim())) };
  return { nameColumn: headers.findIndex((h) => FULL_NAME_H.test(h.trim())), lastNameColumn: -1 };
}

/** The name in one row: the name column, plus the last-name column when one is chosen. */
export function rowName(row: string[], nameColumn: number, lastNameColumn: number): string {
  if (nameColumn < 0) return '';
  const parts = [row[nameColumn] ?? ''];
  if (lastNameColumn >= 0 && lastNameColumn !== nameColumn) parts.push(row[lastNameColumn] ?? '');
  return parts.map((p) => p.trim()).filter(Boolean).join(' ');
}

export function analyzeCsv(text: string): CsvTable {
  const all = parseCsv(text);
  if (all.length === 0) return { headers: [], rows: [], hasHeader: false, emailColumn: -1, nameColumn: -1, lastNameColumn: -1 };

  const first = all[0].map((h) => h.trim());
  const hasHeader = !first.some((f) => f.includes('@'));
  const headers = hasHeader ? first : first.map((_, i) => `Column ${i + 1}`);
  const rows = hasHeader ? all.slice(1) : all;

  let emailColumn = hasHeader ? headers.findIndex((h) => /^e-?mail( address)?$/i.test(h)) : -1;
  if (emailColumn < 0) {
    // Pick the column with the most "@" values.
    let best = -1;
    let bestCount = 0;
    for (let c = 0; c < headers.length; c++) {
      const count = rows.filter((r) => (r[c] ?? '').includes('@')).length;
      if (count > bestCount) {
        best = c;
        bestCount = count;
      }
    }
    emailColumn = best;
  }
  const names = hasHeader ? findNameColumns(headers) : { nameColumn: -1, lastNameColumn: -1 };
  if (names.nameColumn === emailColumn) names.nameColumn = -1;
  return { headers, rows, hasHeader, emailColumn, ...names };
}

export function columnValues(table: CsvTable, column: number): string[] {
  return table.rows.map((r) => (r[column] ?? '').trim());
}
