export interface Transaction {
  /** Deterministic unique identifier (based on Fortis sequence number or SHA-256 hash) */
  id: string;
  /** BNP Paribas Fortis bank sequence number if available */
  sequenceNumber?: string;
  /** Execution date in ISO YYYY-MM-DD format */
  date: string;
  /** Signed amount (negative = expense, positive = income) */
  amount: number;
  /** ISO currency code (e.g., EUR) */
  currency: string;
  /** Normalized IBAN of own bank account (Fortis "Numéro de compte" column) */
  accountIban?: string;
  /** Normalized counterparty IBAN (no spaces, uppercase) */
  counterpartyIban?: string;
  /** Counterparty name from bank statement */
  counterpartyName: string;
  /** Explicit bank communication (if present in CSV) */
  communication?: string;
  /** Full transaction communication / details */
  details: string;
  /** Resolved or manually overridden category ID (level 1 or level 2) */
  categoryId?: string;
  /** Clean merchant name resolved by the rules engine */
  merchantName?: string;
  /** True if the category was manually overridden on this single transaction */
  manualOverride?: boolean;
  /** True if the transaction is marked as an inter-account transfer by a source/destination or keyword rule */
  ignoredTransfer?: boolean;
  /** Google Drive ID of the archived CSV file in exports_bruts/ where the transaction originated */
  sourceFileId?: string;
}

export interface TransactionsFile {
  version: number;
  updatedAt: string;
  transactions: Transaction[];
}

/**
 * Deterministically sorts transactions by descending date (across all merged accounts/CSVs),
 * then by descending sequence number and ID.
 */
export function compareTransactionsByDateDesc(a: Transaction, b: Transaction): number {
  const byDate = b.date.localeCompare(a.date);
  if (byDate !== 0) return byDate;

  const bySeq = (b.sequenceNumber ?? '').localeCompare(a.sequenceNumber ?? '');
  if (bySeq !== 0) return bySeq;

  return a.id.localeCompare(b.id);
}
