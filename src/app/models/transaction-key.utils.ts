import { Transaction } from './transaction.model';
import { normalizeIban } from './text.utils';

export type TransactionContentKeyFields = Pick<
  Transaction,
  'date' | 'amount' | 'counterpartyIban' | 'counterpartyName' | 'details'
>;

export type TransactionSeqKeyFields = Pick<Transaction, 'sequenceNumber' | 'date' | 'amount'>;

/**
 * Legacy sequence key `(seq|date|amount)` used to match transactions imported
 * before `accountIban` was included in deterministic IDs.
 */
export function buildLegacySeqKey(tx: TransactionSeqKeyFields): string | null {
  if (!tx.sequenceNumber) return null;
  return `${tx.sequenceNumber.replace(/\s+/g, '').toUpperCase()}|${tx.date}|${tx.amount.toFixed(2)}`;
}

/**
 * Content-based deduplication / reconciliation key for unnumbered or legacy transactions.
 */
export function buildTransactionContentKey(tx: TransactionContentKeyFields): string {
  return [
    tx.date,
    tx.amount.toFixed(2),
    normalizeIban(tx.counterpartyIban),
    tx.counterpartyName.replace(/\s+/g, ' ').trim().toUpperCase(),
    tx.details.replace(/\s+/g, ' ').trim().toUpperCase(),
  ].join('|');
}
