import { Injectable } from '@angular/core';
import Papa from 'papaparse';
import {
  Transaction,
  buildLegacySeqKey,
  buildTransactionContentKey,
  detectCsvDelimiter,
  normalizeIban,
} from '../../models';

export interface ParsedCsvFileResult {
  fileName: string;
  detectedEncoding: 'UTF-8' | 'ISO-8859-1 / Windows-1252';
  rawText: string;
  totalRows: number;
  parsedTransactions: Transaction[];
  newTransactions: Transaction[];
  duplicateCount: number;
  warnings: string[];
}

export interface CsvPreviewRow {
  lineNumber: number;
  cells: string[];
}

export interface CsvPreviewTable {
  headers: string[];
  rows: CsvPreviewRow[];
}

interface ColumnMapping {
  date?: string;
  amount?: string;
  currency?: string;
  accountIban?: string;
  counterpartyIban?: string;
  counterpartyName?: string;
  communication?: string;
  details?: string;
  sequenceNumber?: string;
  transactionType?: string;
  status?: string;
  rejectionReason?: string;
}

const REJECTED_STATUS_KEYWORDS = ['refus', 'rejet', 'geweigerd', 'rejected', 'declined', 'annul'];

@Injectable({ providedIn: 'root' })
export class CsvImportService {
  /**
   * Parses a BNP Paribas Fortis (Belgium) CSV file, deduplicates internally
   * and against existing transactions in `transactions.json`.
   */
  async parseFortisCsvFile(
    file: File,
    existing: Set<string> | Transaction[],
  ): Promise<ParsedCsvFileResult> {
    const buffer = await file.arrayBuffer();
    const { text, encoding } = this.decodeBuffer(buffer);
    return this.parseFortisCsvText(text, file.name, encoding, existing);
  }

  async parseFortisCsvText(
    rawText: string,
    fileName: string,
    detectedEncoding: 'UTF-8' | 'ISO-8859-1 / Windows-1252',
    existing: Set<string> | Transaction[],
  ): Promise<ParsedCsvFileResult> {
    const cleanedText = rawText.replace(/^\uFEFF/, '').trim();
    const warnings: string[] = [];

    if (!cleanedText) {
      return {
        fileName,
        detectedEncoding,
        rawText: cleanedText,
        totalRows: 0,
        parsedTransactions: [],
        newTransactions: [],
        duplicateCount: 0,
        warnings: ['The CSV file is empty.'],
      };
    }

    const delimiter = detectCsvDelimiter(cleanedText);
    const parsed = Papa.parse<Record<string, string>>(cleanedText, {
      header: true,
      delimiter,
      skipEmptyLines: 'greedy',
      transformHeader: (header) => header.trim(),
    });

    if (parsed.errors.length > 0) {
      for (const err of parsed.errors.slice(0, 5)) {
        warnings.push(`Row ${(err.row ?? 0) + 2}: ${err.message}`);
      }
    }

    const headers = parsed.meta.fields ?? [];
    const mapping = this.resolveColumnMapping(headers);

    if (!mapping.date || !mapping.amount) {
      throw new Error(
        `Required columns not found in "${fileName}" (expected: Execution Date and Amount). Detected columns: ${headers.join(', ') || 'none'}.`,
      );
    }

    const parsedTransactions: Transaction[] = [];
    const dailyOccurrenceMap = new Map<string, number>();

    for (let index = 0; index < parsed.data.length; index++) {
      const row = parsed.data[index];
      const rawDate = (row[mapping.date] ?? '').trim();
      const rawAmount = (row[mapping.amount] ?? '').trim();

      if (!rawDate && !rawAmount) {
        continue;
      }

      // Skip refused / rejected transactions (Fortis Status column)
      const rawStatus = (mapping.status ? row[mapping.status] : '')?.trim() ?? '';
      if (this.isRejectedStatus(rawStatus)) {
        const reason = (mapping.rejectionReason ? row[mapping.rejectionReason] : '')?.trim();
        warnings.push(
          `Row ${index + 2} skipped: rejected transaction (${rawStatus}${reason ? ` — ${reason}` : ''}).`,
        );
        continue;
      }

      const isoDate = this.parseDateToIso(rawDate);
      const amount = this.parseEuropeanAmount(rawAmount);

      if (!isoDate) {
        warnings.push(`Row ${index + 2} skipped: invalid date ("${rawDate}").`);
        continue;
      }
      if (amount === null) {
        warnings.push(`Row ${index + 2} skipped: invalid amount ("${rawAmount}").`);
        continue;
      }

      const currency = (mapping.currency ? row[mapping.currency] : '')?.trim().toUpperCase() || 'EUR';
      const accountIban =
        normalizeIban(mapping.accountIban ? row[mapping.accountIban] : '') || undefined;
      const counterpartyIban =
        normalizeIban(mapping.counterpartyIban ? row[mapping.counterpartyIban] : '') || undefined;
      const rawName = (mapping.counterpartyName ? row[mapping.counterpartyName] : '')?.trim() ?? '';
      const rawCommunication =
        (mapping.communication ? row[mapping.communication] : '')?.trim() ?? '';
      const rawDetails = (mapping.details ? row[mapping.details] : '')?.trim() ?? '';
      const txType = (mapping.transactionType ? row[mapping.transactionType] : '')?.trim() ?? '';
      const rawSequence = (mapping.sequenceNumber ? row[mapping.sequenceNumber] : '')?.trim() ?? '';

      // BNP Paribas Fortis outputs "2026-" (no number after the dash) for pending
      // transactions not yet permanently numbered: ignore it to avoid collisions!
      const sequenceNumber = this.parseValidSequenceNumber(rawSequence);

      const details = this.combineDetails(rawCommunication, rawDetails, txType);
      const counterpartyName =
        rawName || this.extractCounterpartyFromFortisDetails(rawDetails, rawCommunication, txType);

      const id = await this.computeDeterministicId(
        {
          accountIban,
          sequenceNumber,
          date: isoDate,
          amount,
          counterpartyIban,
          counterpartyName,
          details,
        },
        dailyOccurrenceMap,
      );

      parsedTransactions.push({
        id,
        sequenceNumber,
        date: isoDate,
        amount,
        currency,
        accountIban,
        counterpartyIban,
        counterpartyName,
        communication: rawCommunication || undefined,
        details,
      });
    }

    const { knownIds, legacySeqWithDetails, legacyContentCounts } =
      await this.buildExistingLookup(existing);
    const seenInImport = new Set<string>();
    const consumedLegacyContentCounts = new Map<string, number>();
    const newTransactions: Transaction[] = [];
    let duplicateCount = 0;

    for (const tx of parsedTransactions) {
      const seqDateAmtKey = buildLegacySeqKey(tx);
      const contentKey = !tx.sequenceNumber ? buildTransactionContentKey(tx) : null;
      const maxLegacyContent = contentKey ? (legacyContentCounts.get(contentKey) ?? 0) : 0;
      const usedLegacyContent = contentKey
        ? (consumedLegacyContentCounts.get(contentKey) ?? 0)
        : 0;
      const matchesLegacyContent = contentKey !== null && usedLegacyContent < maxLegacyContent;

      const isDuplicate =
        knownIds.has(tx.id) ||
        seenInImport.has(tx.id) ||
        (seqDateAmtKey !== null && legacySeqWithDetails.has(seqDateAmtKey)) ||
        matchesLegacyContent;

      if (isDuplicate) {
        duplicateCount++;
        if (matchesLegacyContent && contentKey !== null) {
          consumedLegacyContentCounts.set(contentKey, usedLegacyContent + 1);
        }
      } else {
        seenInImport.add(tx.id);
        newTransactions.push(tx);
      }
    }

    return {
      fileName,
      detectedEncoding,
      rawText: cleanedText,
      totalRows: parsed.data.length,
      parsedTransactions,
      newTransactions,
      duplicateCount,
      warnings,
    };
  }

  /**
   * Quickly extracts unique own IBANs (`Numéro de compte`) present in a Fortis CSV.
   */
  extractAccountIbansFromCsvText(rawText: string): string[] {
    const cleanedText = rawText.replace(/^\uFEFF/, '').trim();
    if (!cleanedText) return [];
    const delimiter = detectCsvDelimiter(cleanedText);
    const parsed = Papa.parse<Record<string, string>>(cleanedText, {
      header: true,
      delimiter,
      skipEmptyLines: 'greedy',
      transformHeader: (header) => header.trim(),
    });
    const mapping = this.resolveColumnMapping(parsed.meta.fields ?? []);
    if (!mapping.accountIban) return [];

    const ibans = new Set<string>();
    for (const row of parsed.data) {
      const iban = normalizeIban(row[mapping.accountIban]);
      if (iban) ibans.add(iban);
    }
    return Array.from(ibans);
  }

  /**
   * Parses raw CSV text into a generic header/rows table for preview modals.
   */
  parseCsvPreviewTable(rawText: string): CsvPreviewTable {
    const cleaned = rawText.replace(/^\uFEFF/, '').trim();
    if (!cleaned) {
      return { headers: [], rows: [] };
    }

    const delimiter = detectCsvDelimiter(cleaned);
    const parsed = Papa.parse<string[]>(cleaned, {
      header: false,
      delimiter,
      skipEmptyLines: 'greedy',
    });

    const data = parsed.data ?? [];
    if (data.length === 0) {
      return { headers: [], rows: [] };
    }

    const headers = data[0].map((h) => h.trim());
    const rows = data.slice(1).map((cells, idx) => ({
      lineNumber: idx + 2,
      cells,
    }));
    return { headers, rows };
  }

  /**
   * Validates a BNP Paribas Fortis sequence number.
   * Rejects incomplete prefixes like "2026-" (pending transactions)
   * that would cause false duplicates if used as a unique ID.
   */
  parseValidSequenceNumber(raw: string): string | undefined {
    const cleaned = raw.replace(/\s+/g, '').toUpperCase();
    if (!cleaned) return undefined;
    // E.g. "2026-" or "-" -> incomplete, not yet assigned by the bank
    if (cleaned.endsWith('-') || /^\d{4}-0*$/.test(cleaned)) {
      return undefined;
    }
    return cleaned;
  }

  /**
   * Extracts the real merchant name from the Details field of a BNP Paribas Fortis
   * card payment when "Counterparty Name" is empty.
   *
   * Real example:
   * "PAIEMENT AVEC LA CARTE DE DEBIT NUMERO 4871 04XX XXXX 8858 DR LAURENT GUIOT NAMUR 24/11/2026 VISA DEBIT - Google Pay REFERENCE BANQUE : 2611251424241850 DATE VALEUR : 24/11/2026"
   * -> "DR LAURENT GUIOT NAMUR"
   */
  extractCounterpartyFromFortisDetails(
    details: string,
    communication: string,
    txType: string,
  ): string {
    const source = (details || communication || '').replace(/\s+/g, ' ').trim();
    if (!source) {
      return txType || 'Unknown';
    }

    // 1. Fortis bank card pattern: "... NUMERO <masked card> <MERCHANT> <DD/MM/YYYY> ..."
    const cardPattern =
      /(?:NUM[EÉ]RO|NUMMER|CARD)\s+(?:[0-9X*]{4}\s+){2,3}[0-9X*]{4}\s+(.+?)(?:\s+\d{2}[/.-]\d{2}[/.-]\d{2,4}\b|\s+(?:BANCONTACT|VISA|MAESTRO|MASTERCARD|DEBIT|REFERENCE\s+BANQUE|BANKREFERENTIE|DATE\s+VALEUR|VALUTADATUM)\b|$)/i;
    const cardMatch = cardPattern.exec(source);
    if (cardMatch?.[1]) {
      const merchant = cardMatch[1].replace(/\s+/g, ' ').trim();
      if (merchant.length >= 2) {
        return merchant;
      }
    }

    // 2. Fallback if no masked card number: strip Fortis technical metadata
    const stripped = source
      .replace(
        /^(PAIEMENT\s+AVEC\s+LA\s+CARTE\s+DE\s+DEBIT|PAIEMENT\s+PAR\s+CARTE|PAIEMENT\s+SANS\s+CONTACT|BETALING\s+MET\s+DEBETKAART|BETALING\s+MET\s+KAART|RETRAIT\s+D['’]ESPECES|DOMICILIATION\s+EUROPEENNE|VIREMENT\s+EN\s+EUROS|ORDRE\s+PERMANENT)\s*/i,
        '',
      )
      .replace(/REFERENCE\s+BANQUE\s*:.*$/i, '')
      .replace(/BANKREFERENTIE\s*:.*$/i, '')
      .replace(/DATE\s+VALEUR\s*:.*$/i, '')
      .replace(/VALUTADATUM\s*:.*$/i, '')
      .replace(/\s+\d{2}[/.-]\d{2}[/.-]\d{2,4}\b.*$/i, '')
      .trim();

    if (stripped.length >= 2) {
      return stripped.slice(0, 80);
    }

    return txType || source.slice(0, 60) || 'Unknown';
  }

  /**
   * Computes a deterministic SHA-256 ID:
   * - If a valid `sequenceNumber` is present: SHA-256 of `fortis-seq:<accountIban>:<sequenceNumber>`
   *   (or `fortis-seq:<sequenceNumber>` if no account IBAN is present).
   *   Including `accountIban` prevents collisions between two Fortis accounts whose sequence
   *   numbers both restart from `YYYY-00001`.
   * - Otherwise: SHA-256 of `[accountIban|]date|amount|iban|name|details#<daily_occurrence>`
   */
  async computeDeterministicId(
    fields: {
      accountIban?: string;
      sequenceNumber?: string;
      date: string;
      amount: number;
      counterpartyIban?: string;
      counterpartyName: string;
      details: string;
    },
    dailyOccurrenceMap: Map<string, number>,
  ): Promise<string> {
    const normalizedAccount = normalizeIban(fields.accountIban);

    if (fields.sequenceNumber) {
      const normalizedSeq = fields.sequenceNumber.replace(/\s+/g, '').toUpperCase();
      const seqKey = normalizedAccount
        ? `fortis-seq:${normalizedAccount}:${normalizedSeq}`
        : `fortis-seq:${normalizedSeq}`;
      return this.sha256Hex(seqKey);
    }

    const baseParts = [
      fields.date,
      fields.amount.toFixed(2),
      fields.counterpartyIban ?? '',
      fields.counterpartyName.trim().toUpperCase(),
      fields.details.trim().toUpperCase(),
    ];
    if (normalizedAccount) {
      baseParts.unshift(normalizedAccount);
    }
    const baseSignature = baseParts.join('|');

    const occurrence = (dailyOccurrenceMap.get(baseSignature) ?? 0) + 1;
    dailyOccurrenceMap.set(baseSignature, occurrence);

    return this.sha256Hex(`${baseSignature}#${occurrence}`);
  }

  /**
   * Builds deduplication keys for already-saved transactions,
   * including backward compatibility with legacy IDs (without `accountIban`).
   *
   * Safety: for a legacy transaction whose ID is not yet in `fortis-seq:<accountIban>:<seq>` format,
   * we require matching `(seq, date, amount)` rather than `(accountIban, seq)` alone,
   * so a corrupted `accountIban` on a legacy transaction from another account can never block the real account.
   */
  private async buildExistingLookup(existing: Set<string> | Transaction[]): Promise<{
    knownIds: Set<string>;
    legacySeqWithDetails: Set<string>;
    legacyContentCounts: Map<string, number>;
  }> {
    if (existing instanceof Set) {
      return {
        knownIds: existing,
        legacySeqWithDetails: new Set<string>(),
        legacyContentCounts: new Map<string, number>(),
      };
    }

    const knownIds = new Set<string>();
    const legacySeqWithDetails = new Set<string>();
    const legacyContentCounts = new Map<string, number>();

    for (const tx of existing) {
      knownIds.add(tx.id);

      if (tx.sequenceNumber) {
        const seqKey = buildLegacySeqKey(tx);
        if (seqKey) legacySeqWithDetails.add(seqKey);
      } else {
        const contentKey = buildTransactionContentKey(tx);
        legacyContentCounts.set(contentKey, (legacyContentCounts.get(contentKey) ?? 0) + 1);
      }
    }

    return { knownIds, legacySeqWithDetails, legacyContentCounts };
  }

  parseEuropeanAmount(raw: string): number | null {
    if (!raw) return null;
    let cleaned = raw
      .trim()
      .replace(/\u00A0/g, '')
      .replace(/\s+/g, '')
      .replace(/€/g, '')
      .replace(/EUR/gi, '');

    if (!cleaned) return null;

    const hasComma = cleaned.includes(',');
    const hasDot = cleaned.includes('.');

    if (hasComma && hasDot) {
      if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
        // European format: 1.250,50
        cleaned = cleaned.replace(/\./g, '').replace(',', '.');
      } else {
        // US/UK format: 1,250.50
        cleaned = cleaned.replace(/,/g, '');
      }
    } else if (hasComma) {
      // European format: -12,50
      cleaned = cleaned.replace(',', '.');
    }

    const num = Number(cleaned);
    if (!Number.isFinite(num)) return null;
    return Math.round(num * 100) / 100;
  }

  parseDateToIso(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    // YYYY-MM-DD
    const isoMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(trimmed);
    if (isoMatch) {
      return this.formatValidDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    }

    // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY (Fortis standard)
    const euMatch = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(trimmed);
    if (euMatch) {
      return this.formatValidDate(Number(euMatch[3]), Number(euMatch[2]), Number(euMatch[1]));
    }

    return null;
  }

  private combineDetails(communication: string, details: string, txType: string): string {
    const cleanComm = communication.replace(/\s+/g, ' ').trim();
    const cleanDetails = details.replace(/\s+/g, ' ').trim();

    if (cleanComm && cleanDetails) {
      if (cleanDetails.toLowerCase().includes(cleanComm.toLowerCase())) {
        return cleanDetails;
      }
      return `${cleanComm} — ${cleanDetails}`;
    }

    return cleanDetails || cleanComm || txType || '';
  }

  private isRejectedStatus(status: string): boolean {
    if (!status) return false;
    const norm = this.normalizeHeader(status);
    return REJECTED_STATUS_KEYWORDS.some((kw) => norm.includes(kw));
  }

  private formatValidDate(year: number, month: number, day: number): string | null {
    if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
      return null;
    }
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    return `${year}-${mm}-${dd}`;
  }

  private decodeBuffer(buffer: ArrayBuffer): {
    text: string;
    encoding: 'UTF-8' | 'ISO-8859-1 / Windows-1252';
  } {
    try {
      const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      return { text: utf8, encoding: 'UTF-8' };
    } catch {
      const latin = new TextDecoder('windows-1252').decode(buffer);
      return { text: latin, encoding: 'ISO-8859-1 / Windows-1252' };
    }
  }

  private resolveColumnMapping(headers: string[]): ColumnMapping {
    const normalizedHeaders = headers.map((original) => ({
      original,
      norm: this.normalizeHeader(original),
    }));

    const findMatch = (
      candidates: string[],
      fallbackIncludes?: string[],
      excludeIncludes?: string[],
    ): string | undefined => {
      const isAllowed = (norm: string) =>
        !excludeIncludes || !excludeIncludes.some((ex) => norm.includes(ex));

      for (const candidate of candidates) {
        const exact = normalizedHeaders.find((h) => h.norm === candidate && isAllowed(h.norm));
        if (exact) return exact.original;
      }
      if (fallbackIncludes) {
        for (const inc of fallbackIncludes) {
          const partial = normalizedHeaders.find(
            (h) => h.norm.includes(inc) && isAllowed(h.norm),
          );
          if (partial) return partial.original;
        }
      }
      return undefined;
    };

    return {
      sequenceNumber: findMatch(
        [
          'n de sequence',
          'no de sequence',
          'numero de sequence',
          'sequence',
          'volgnummer',
          'sequence number',
        ],
        ['sequence', 'volgnummer'],
      ),
      date: findMatch(
        [
          'date d execution',
          'date execution',
          'date operation',
          'date de valeur',
          'date valeur',
          'date',
          'uitvoeringsdatum',
          'valutadatum',
          'execution date',
          'value date',
        ],
        ['execution', 'uitvoeringsdatum', 'date'],
      ),
      amount: findMatch(['montant', 'bedrag', 'amount'], ['montant', 'bedrag', 'amount']),
      currency: findMatch(
        ['devise du compte', 'devise', 'munt', 'valuta', 'currency'],
        ['devise', 'munt', 'currency'],
      ),
      accountIban: findMatch(
        [
          'numero de compte',
          'n de compte',
          'no de compte',
          'compte',
          'rekeningnummer',
          'account number',
          'own account',
        ],
        ['numero de compte', 'rekeningnummer', 'account number'],
        ['contrepartie', 'tegenpartij', 'counterparty'],
      ),
      counterpartyIban: findMatch(
        [
          'contrepartie',
          'compte de la contrepartie',
          'compte contrepartie',
          'numero de compte de la contrepartie',
          'iban de la contrepartie',
          'tegenpartij',
          'rekening tegenpartij',
          'counterparty account',
          'counterparty iban',
          'iban',
        ],
        ['compte de la contrepartie', 'compte contrepartie', 'rekening tegenpartij', 'iban'],
      ),
      counterpartyName: findMatch(
        [
          'nom de la contrepartie',
          'nom contrepartie',
          'naam van de tegenpartij',
          'naam tegenpartij',
          'counterparty name',
          'beneficiaire',
        ],
        [
          'nom de la contrepartie',
          'nom contrepartie',
          'naam van de tegenpartij',
          'counterparty name',
        ],
      ),
      communication: findMatch(
        ['communication', 'mededeling', 'message'],
        ['communication', 'mededeling'],
      ),
      details: findMatch(
        ['details', 'libelle', 'description', 'omschrijving'],
        ['detail', 'libelle', 'omschrijving', 'description'],
      ),
      transactionType: findMatch(
        ['type de transaction', 'type operation', 'type', 'transactietype', 'transaction type'],
        ['type de transaction', 'transactietype'],
      ),
      status: findMatch(['statut', 'status'], ['statut', 'status']),
      rejectionReason: findMatch(
        ['motif du refus', 'raison du refus', 'reden van weigering', 'rejection reason'],
        ['refus', 'weigering', 'rejection'],
      ),
    };
  }

  private normalizeHeader(header: string): string {
    return header
      .replace(/[º°]/g, '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/['’]/g, ' ')
      .replace(/[^a-zA-Z0-9]+/g, ' ')
      .trim()
      .toLowerCase();
  }

  private async sha256Hex(input: string): Promise<string> {
    const encoded = new TextEncoder().encode(input);
    const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
    const bytes = new Uint8Array(hashBuffer);
    let hex = '';
    for (const b of bytes) {
      hex += b.toString(16).padStart(2, '0');
    }
    return hex;
  }
}
