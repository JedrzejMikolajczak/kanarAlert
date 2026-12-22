import type { Readable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';

/**
 * Strumieniowy parser CSV zgodny z RFC 4180:
 * - usuwa UTF-8 BOM na początku pliku,
 * - obsługuje CRLF oraz LF,
 * - obsługuje pola w cudzysłowach, escapowane cudzysłowy ("") oraz przecinki i nowe linie w cudzysłowach,
 * - nie buforuje całego pliku w pamięci.
 */
export async function parseCsvStream(
  stream: Readable,
  onRow: (fields: string[], rowNumber: number) => void,
): Promise<void> {
  const decoder = new StringDecoder('utf8');
  let isFirstChunk = true;
  let inQuotes = false;
  let field = '';
  let row: string[] = [];
  let rowNumber = 0;
  let pendingQuoteInQuotedField = false;
  let pendingCr = false;

  const emitRow = (): void => {
    row.push(field);
    field = '';
    // Pomijamy całkowicie puste linie (np. końcowy znak nowej linii).
    if (row.length === 1 && row[0] === '') {
      row = [];
      return;
    }
    rowNumber += 1;
    onRow(row, rowNumber);
    row = [];
  };

  const processText = (text: string): void => {
    let start = 0;
    if (isFirstChunk) {
      isFirstChunk = false;
      if (text.charCodeAt(0) === 0xfeff) {
        start = 1;
      }
    }

    for (let i = start; i < text.length; i += 1) {
      const ch = text[i]!;

      if (pendingCr) {
        pendingCr = false;
        if (ch === '\n') {
          continue;
        }
      }

      if (pendingQuoteInQuotedField) {
        pendingQuoteInQuotedField = false;
        if (ch === '"') {
          field += '"';
          continue;
        }
        inQuotes = false;
        if (ch === ',') {
          row.push(field);
          field = '';
          continue;
        }
        if (ch === '\r') {
          pendingCr = true;
          emitRow();
          continue;
        }
        if (ch === '\n') {
          emitRow();
          continue;
        }
        throw new Error(
          `Nieprawidłowy znak "${ch}" po cudzysłowie zamykającym w wierszu ${rowNumber + 1}.`,
        );
      }

      if (inQuotes) {
        if (ch === '"') {
          pendingQuoteInQuotedField = true;
        } else {
          field += ch;
        }
        continue;
      }

      if (ch === '"' && field.length === 0) {
        inQuotes = true;
        continue;
      }

      if (ch === ',') {
        row.push(field);
        field = '';
        continue;
      }

      if (ch === '\r') {
        pendingCr = true;
        emitRow();
        continue;
      }

      if (ch === '\n') {
        emitRow();
        continue;
      }

      field += ch;
    }
  };

  for await (const chunk of stream) {
    const str = typeof chunk === 'string' ? chunk : decoder.write(chunk as Buffer);
    if (str.length > 0) {
      processText(str);
    }
  }

  const tail = decoder.end();
  if (tail.length > 0) {
    processText(tail);
  }

  if (pendingQuoteInQuotedField) {
    inQuotes = false;
    pendingQuoteInQuotedField = false;
  }

  if (inQuotes) {
    throw new Error(`Niezamknięty cudzysłów w pliku CSV (wiersz ${rowNumber + 1}).`);
  }

  if (field.length > 0 || row.length > 0) {
    emitRow();
  }
}

export function buildColumnIndex(
  header: string[],
  requiredColumns: readonly string[],
  fileName: string,
): Map<string, number> {
  const index = new Map<string, number>();
  for (let i = 0; i < header.length; i += 1) {
    const col = header[i]!.trim();
    if (col.length > 0 && !index.has(col)) {
      index.set(col, i);
    }
  }

  const missing = requiredColumns.filter((col) => !index.has(col));
  if (missing.length > 0) {
    throw new Error(
      `Plik GTFS "${fileName}" nie zawiera wymaganych kolumn: ${missing.join(', ')}.`,
    );
  }

  return index;
}

export function getField(row: string[], colIndex: Map<string, number>, name: string): string {
  const idx = colIndex.get(name);
  if (idx === undefined || idx >= row.length) {
    return '';
  }
  return row[idx]!;
}
