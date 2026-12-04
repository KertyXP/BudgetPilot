import { Transaction } from './transaction.model';

export interface TransactionPreviewInfo {
  /** Cleaned bank communication (empty if missing or "PAS DE COMMUNICATION") */
  communication: string;
  /** Transaction type / channel (e.g., "Bancontact", "Visa Debit · Google Pay", "Bank Transfer · Mobile Banking") */
  channel: string;
  /** Remaining relevant info (location, time, useful reference), stripped of technical noise */
  extra: string;
}

/**
 * Formats an ISO YYYY-MM-DD date into readable DD/MM/YYYY format.
 */
export function formatIsoDateFr(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate ?? '').trim());
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/**
 * Cleanly extracts communication, payment channel, and relevant details
 * from a transaction (especially verbose BNP Paribas Fortis descriptions).
 */
export function parseTransactionPreview(
  tx: Transaction,
  redundantLabel?: string,
): TransactionPreviewInfo {
  const rawDetails = (tx.details ?? '').replace(/\s+/g, ' ').trim();
  let communication = (tx.communication ?? '').replace(/\s+/g, ' ').trim();
  let body = rawDetails;

  // CsvImportService joins `communication` and `details` with " — " when distinct
  const sepIdx = rawDetails.indexOf(' — ');
  if (sepIdx !== -1) {
    const left = rawDetails.slice(0, sepIdx).trim();
    const right = rawDetails.slice(sepIdx + 3).trim();
    if (!communication && left) {
      communication = left;
    }
    body = right;
  }

  // Extract "COMMUNICATION : ..." from Fortis body if not already found
  if (!communication && body) {
    const commMatch =
      /\b(?:COMMUNICATION|MEDEDELING)\s*:\s*(.+?)(?=\s+(?:REFERENCE\s+BANQUE|BANKREFERENTIE|DATE\s+VALEUR|VALUTADATUM|NUMERO\s+DE\s+MANDAT|REFERENCE\s+DONNEUR)\b|$)/i.exec(
        body,
      );
    if (commMatch?.[1]) {
      communication = commMatch[1].trim();
    }
  }

  if (/^(pas\s+de\s+communication|geen\s+mededeling)$/i.test(communication)) {
    communication = '';
  }

  // Detect channel / transaction type
  const channels: string[] = [];
  const pushChannel = (label: string) => {
    if (!channels.includes(label)) channels.push(label);
  };

  if (/\b(DOMICILIATION|DOMICILIERING)\b/i.test(body)) pushChannel('Direct Debit');
  else if (/\b(ORDRE\s+PERMANENT|DOORLOPENDE\s+OPDRACHT)\b/i.test(body)) pushChannel('Standing Order');
  else if (/\b(RETRAIT\s+D['’]ESPECES|GELDOPNAME)\b/i.test(body)) pushChannel('Cash Withdrawal');
  else if (/\b(VIREMENT|OVERSCHRIJVING)\b/i.test(body)) pushChannel('Bank Transfer');
  else if (/^FRAIS\b/i.test(body)) pushChannel('Fees');

  if (/\bBANCONTACT\b/i.test(body)) pushChannel('Bancontact');
  if (/\bVISA\s+DEBIT\b/i.test(body)) pushChannel('Visa Debit');
  else if (/\bVISA\b/i.test(body)) pushChannel('Visa');
  if (/\bMASTERCARD\b/i.test(body)) pushChannel('Mastercard');
  if (/\bMAESTRO\b/i.test(body)) pushChannel('Maestro');
  if (/\bGOOGLE\s+PAY\b/i.test(body)) pushChannel('Google Pay');
  if (/\bAPPLE\s+PAY\b/i.test(body)) pushChannel('Apple Pay');
  if (/\bECOMMERCE\b/i.test(body)) pushChannel('eCommerce');
  if (/\bMOBILE\s+BANKING\b/i.test(body)) pushChannel('Mobile Banking');
  else if (/\bEASY\s+BANKING\b/i.test(body)) pushChannel('Easy Banking');

  // Extract optional time (e.g., 09:48) on Bancontact payments
  const timeMatch = /\b(\d{2}:\d{2})\b/.exec(body);
  const timeStr = timeMatch?.[1] ?? '';

  // Strip Fortis technical noise to keep relevant details
  let extra = body
    .replace(/\b(?:REFERENCE\s+BANQUE|BANKREFERENTIE)\s*:.*$/i, '')
    .replace(/\b(?:DATE\s+VALEUR|VALUTADATUM)\s*:.*$/i, '')
    .replace(
      /\b(?:COMMUNICATION|MEDEDELING)\s*:\s*.+?(?=\s+(?:REFERENCE\s+BANQUE|BANKREFERENTIE|DATE\s+VALEUR|VALUTADATUM|NUMERO\s+DE\s+MANDAT)\b|$)/gi,
      '',
    )
    .replace(/\b(?:PAS\s+DE\s+COMMUNICATION|GEEN\s+MEDEDELING)\b/gi, '')
    .replace(/\bREFERENCE\s+DONNEUR\s+D['’]ORDRE\s*:\s*\S+/gi, '')
    .replace(/\bNUMERO\s+DE\s+MANDAT\s*:\s*\S+/gi, '')
    .replace(/\bREFERENCE\s*:\s*\S+/gi, '')
    .replace(
      /^(?:PAIEMENT\s+AVEC\s+LA\s+CARTE\s+DE\s+DEBIT|PAIEMENT\s+PAR\s+CARTE|PAIEMENT\s+SANS\s+CONTACT|BETALING\s+MET\s+DEBETKAART|BETALING\s+MET\s+KAART)\s*/i,
      '',
    )
    .replace(/^(?:NUM[EÉ]RO|NUMMER|CARD)\s+(?:[0-9X*]{4}\s+){2,3}[0-9X*]{4}\s*/i, '')
    .replace(
      /^(?:VIREMENT\s+EN\s+EUROS|VIREMENT|OVERSCHRIJVING)\s+(?:AU|DU|VAN|NAAR)\s+(?:COMPTE|REKENING)\s+[A-Z]{2}\d{2}(?:\s*(?!BIC\b)[A-Z0-9]{2,4}){2,7}\s*/i,
      '',
    )
    .replace(/^(?:DOMICILIATION\s+EUROPEENNE|DOMICILIATION)\s+(?:DE|VAN)\s*/i, '')
    .replace(/\bBIC\s+[A-Z0-9]{8,11}\b/gi, '')
    .replace(/\b(?:VIA\s+)?(?:MOBILE|EASY)\s+BANKING\b/gi, '')
    .replace(/\bEXECUTE\s+LE\s+\d{2}[/.-]\d{2}(?:[/.-]\d{2,4})?\b/gi, '')
    .replace(/\b\d{2}[/.-]\d{2}[/.-]\d{2,4}\b/g, '')
    .replace(/\b\d{2}:\d{2}\b/g, '')
    .replace(
      /\b(?:BANCONTACT|VISA\s+DEBIT|VISA|MASTERCARD|MAESTRO|GOOGLE\s+PAY|APPLE\s+PAY|ECOMMERCE)\b/gi,
      '',
    )
    .replace(/\s*[-–—·]+\s*$/g, '')
    .replace(/^\s*[-–—·]+\s*/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // Avoid repeating the exact name already shown as the group or counterparty title
  const normEq = (a: string, b: string) =>
    a
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim() ===
    b
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();

  if (
    extra &&
    ((redundantLabel && normEq(extra, redundantLabel)) ||
      (tx.counterpartyName && normEq(extra, tx.counterpartyName)))
  ) {
    extra = '';
  }

  // If communication is identical to `extra`, don't duplicate it
  if (extra && communication && normEq(extra, communication)) {
    extra = '';
  }

  if (timeStr) {
    extra = extra ? `${extra} · ${timeStr}` : timeStr;
  }

  return {
    communication,
    channel: channels.join(' · '),
    extra,
  };
}
