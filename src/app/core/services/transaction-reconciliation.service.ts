import { Injectable, inject } from '@angular/core';
import {
  RulesConfig,
  Transaction,
  buildLegacySeqKey,
  buildTransactionContentKey,
  compareTransactionsByDateDesc,
  normalizeIban,
} from '../../models';
import { CategorizationEngineService } from './categorization-engine.service';

export interface UploadedCsvFileMeta {
  driveFileId: string;
  tagId?: string;
  accountIbans?: string[];
  transactionIds?: string[];
}

export interface ParsedArchiveInput {
  archiveFileId: string;
  fileName: string;
  tagId?: string;
  transactions: Transaction[];
}

export interface ImportReconciliationResult {
  mergedTransactions: Transaction[];
  importedCount: number;
  enrichedCount: number;
  hasNewFileTags: boolean;
  updatedImportedFileTags: Record<string, string>;
  updatedAccountFileTags: Record<string, string>;
}

export interface ArchiveRebuildResult {
  finalTransactions: Transaction[];
  updatedRules: RulesConfig;
  added: number;
  removedDuplicates: number;
}

/**
 * Pure domain service responsible for transaction duplicate detection,
 * incremental CSV import enrichment, and full archive reconstruction.
 */
@Injectable({ providedIn: 'root' })
export class TransactionReconciliationService {
  private readonly engine = inject(CategorizationEngineService);

  /**
   * Detects suspected legacy duplicates (e.g., same transaction appearing twice
   * with/without `accountIban` from imports prior to multi-account IDs).
   */
  countSuspectedDuplicates(transactions: readonly Transaction[]): number {
    const seenSeq = new Set<string>();
    const seenUnnumbered = new Map<string, Set<string>>();
    let duplicates = 0;

    for (const tx of transactions) {
      const seqKey = buildLegacySeqKey(tx);
      if (seqKey) {
        if (seenSeq.has(seqKey)) {
          duplicates++;
        } else {
          seenSeq.add(seqKey);
        }
      } else {
        const contentKey = buildTransactionContentKey(tx);
        const ibanKey = normalizeIban(tx.accountIban) || '__none__';
        const ibans = seenUnnumbered.get(contentKey);
        if (ibans) {
          if (ibans.has('__none__') !== (ibanKey === '__none__')) {
            duplicates++;
          }
          ibans.add(ibanKey);
        } else {
          seenUnnumbered.set(contentKey, new Set([ibanKey]));
        }
      }
    }

    return duplicates;
  }

  /**
   * Merges newly imported transactions with existing ones, backfilling missing
   * `accountIban` / `sourceFileId` metadata and updating file-tag mappings.
   */
  reconcileImport(params: {
    existingTransactions: readonly Transaction[];
    newTransactions: readonly Transaction[];
    uploadedFiles: readonly UploadedCsvFileMeta[];
    rules: RulesConfig;
    allParsedTransactions?: readonly Transaction[];
  }): ImportReconciliationResult {
    const { existingTransactions, newTransactions, uploadedFiles, rules, allParsedTransactions } =
      params;

    const updatedImportedFileTags: Record<string, string> = {
      ...(rules.importedFileTags ?? {}),
    };
    const updatedAccountFileTags: Record<string, string> = {
      ...(rules.accountFileTags ?? {}),
    };

    const sourceFileByTxId = new Map<string, string>();
    const sourceFileByLegacySeq = new Map<string, string>();
    const sourceFileByContent = new Map<string, string>();
    const accountById = new Map<string, string>();
    const accountByLegacySeq = new Map<string, string>();
    const accountByContent = new Map<string, string>();
    let hasNewFileTags = false;

    const parsedTxById = new Map<string, Transaction>();
    if (allParsedTransactions) {
      for (const parsedTx of allParsedTransactions) {
        parsedTxById.set(parsedTx.id, parsedTx);
        if (parsedTx.accountIban) {
          accountById.set(parsedTx.id, parsedTx.accountIban);
          const seqKey = buildLegacySeqKey(parsedTx);
          if (seqKey) accountByLegacySeq.set(seqKey, parsedTx.accountIban);
          accountByContent.set(buildTransactionContentKey(parsedTx), parsedTx.accountIban);
        }
      }
    }

    const setPreferredSourceFile = (
      map: Map<string, string>,
      key: string,
      fileId: string,
      hasTag: boolean,
    ) => {
      const existingId = map.get(key);
      if (!existingId) {
        map.set(key, fileId);
        return;
      }
      // Never overwrite a tagged file with an untagged file
      const existingHasTag = Boolean(updatedImportedFileTags[existingId]);
      if (hasTag && !existingHasTag) {
        map.set(key, fileId);
      }
    };

    for (const file of uploadedFiles) {
      const { driveFileId, tagId, accountIbans, transactionIds } = file;
      if (tagId) {
        updatedImportedFileTags[driveFileId] = tagId;
        if (accountIbans) {
          for (const iban of accountIbans) {
            const norm = normalizeIban(iban);
            if (norm) updatedAccountFileTags[norm] = tagId;
          }
        }
        hasNewFileTags = true;
      }

      if (transactionIds) {
        const fileHasTag = Boolean(tagId || updatedImportedFileTags[driveFileId]);
        for (const txId of transactionIds) {
          setPreferredSourceFile(sourceFileByTxId, txId, driveFileId, fileHasTag);
          const parsedTx = parsedTxById.get(txId);
          if (parsedTx) {
            const seqKey = buildLegacySeqKey(parsedTx);
            if (seqKey) {
              setPreferredSourceFile(sourceFileByLegacySeq, seqKey, driveFileId, fileHasTag);
            }
            setPreferredSourceFile(
              sourceFileByContent,
              buildTransactionContentKey(parsedTx),
              driveFileId,
              fileHasTag,
            );
          }
        }
      }
    }

    const taggedNewTransactions = newTransactions.map((tx) => {
      const sourceFileId = sourceFileByTxId.get(tx.id) ?? tx.sourceFileId;
      return sourceFileId ? { ...tx, sourceFileId } : tx;
    });
    const categorizedNew = this.engine.categorizeAll(taggedNewTransactions, rules);

    let enrichedCount = 0;
    const existingUpdated = existingTransactions.map((tx) => {
      const seqKey = buildLegacySeqKey(tx);
      const contentKey = buildTransactionContentKey(tx);

      const candidateSourceFileId =
        sourceFileByTxId.get(tx.id) ??
        (seqKey ? sourceFileByLegacySeq.get(seqKey) : undefined) ??
        sourceFileByContent.get(contentKey);

      const currentHasTag = Boolean(tx.sourceFileId && updatedImportedFileTags[tx.sourceFileId]);
      const candidateHasTag = Boolean(
        candidateSourceFileId && updatedImportedFileTags[candidateSourceFileId],
      );
      const matchedSourceFileId =
        (!tx.sourceFileId && candidateSourceFileId) ||
        (!currentHasTag && candidateHasTag && candidateSourceFileId !== tx.sourceFileId)
          ? candidateSourceFileId
          : undefined;

      const matchedAccount = !tx.accountIban
        ? (accountById.get(tx.id) ??
          (seqKey ? accountByLegacySeq.get(seqKey) : undefined) ??
          accountByContent.get(contentKey))
        : undefined;

      if (matchedAccount || matchedSourceFileId) {
        enrichedCount++;
        return this.engine.categorizeTransaction(
          {
            ...tx,
            accountIban: matchedAccount ?? tx.accountIban,
            sourceFileId: matchedSourceFileId ?? tx.sourceFileId,
          },
          rules,
        );
      }
      return tx;
    });

    const existingIds = new Set(existingUpdated.map((t) => t.id));
    const uniqueToAdd = categorizedNew.filter((t) => !existingIds.has(t.id));
    const mergedTransactions = [...uniqueToAdd, ...existingUpdated].sort(
      compareTransactionsByDateDesc,
    );

    return {
      mergedTransactions,
      importedCount: uniqueToAdd.length,
      enrichedCount,
      hasNewFileTags,
      updatedImportedFileTags,
      updatedAccountFileTags,
    };
  }

  /**
   * Rebuilds canonical transactions from all archived CSVs while preserving
   * manual category overrides and non-archived orphan transactions.
   */
  rebuildFromArchives(params: {
    existingTransactions: readonly Transaction[];
    archives: readonly ParsedArchiveInput[];
    rules: RulesConfig;
  }): ArchiveRebuildResult {
    const { existingTransactions, archives, rules } = params;
    const importedFileTags: Record<string, string> = { ...(rules.importedFileTags ?? {}) };
    const rebuiltAccountFileTags: Record<string, string> = {};

    // 1. Merge canonical transactions from all archives
    const canonicalById = new Map<string, Transaction>();
    const canonicalSeqKeys = new Set<string>();
    const canonicalContentKeys = new Set<string>();

    for (const arch of archives) {
      const archTagId = arch.tagId ?? importedFileTags[arch.archiveFileId];
      if (archTagId) {
        importedFileTags[arch.archiveFileId] = archTagId;
      }
      const archHasTag = Boolean(archTagId);

      for (const tx of arch.transactions) {
        if (archTagId && tx.accountIban) {
          const normAcc = normalizeIban(tx.accountIban);
          if (normAcc) rebuiltAccountFileTags[normAcc] = archTagId;
        }

        const existing = canonicalById.get(tx.id);
        if (!existing) {
          canonicalById.set(tx.id, { ...tx, sourceFileId: arch.archiveFileId });
        } else {
          const existingHasTag = Boolean(
            existing.sourceFileId && importedFileTags[existing.sourceFileId],
          );
          if (archHasTag && !existingHasTag) {
            canonicalById.set(tx.id, { ...existing, sourceFileId: arch.archiveFileId });
          }
        }

        const seqKey = buildLegacySeqKey(tx);
        if (seqKey) canonicalSeqKeys.add(seqKey);
        canonicalContentKeys.add(buildTransactionContentKey(tx));
      }
    }

    // 2. Preserve all existing manual overrides
    const overrideById = new Map<string, { categoryId: string; merchantName?: string }>();
    const overrideBySeq = new Map<string, { categoryId: string; merchantName?: string }>();
    const overrideByContent = new Map<string, { categoryId: string; merchantName?: string }>();

    for (const tx of existingTransactions) {
      if (tx.manualOverride && tx.categoryId) {
        const payload = { categoryId: tx.categoryId, merchantName: tx.merchantName };
        overrideById.set(tx.id, payload);
        const seqKey = buildLegacySeqKey(tx);
        if (seqKey) overrideBySeq.set(seqKey, payload);
        overrideByContent.set(buildTransactionContentKey(tx), payload);
      }
    }

    // 3. Re-apply manual overrides onto canonical transactions
    const canonicalList: Transaction[] = Array.from(canonicalById.values()).map((tx) => {
      const seqKey = buildLegacySeqKey(tx);
      const override =
        overrideById.get(tx.id) ??
        (seqKey ? overrideBySeq.get(seqKey) : undefined) ??
        overrideByContent.get(buildTransactionContentKey(tx));
      if (override) {
        return {
          ...tx,
          categoryId: override.categoryId,
          merchantName: override.merchantName ?? tx.merchantName,
          manualOverride: true,
        };
      }
      return tx;
    });

    // 4. Preserve transactions that did not come from any archive
    const preservedOrphans: Transaction[] = [];
    let matchedExistingCount = 0;
    for (const tx of existingTransactions) {
      const seqKey = buildLegacySeqKey(tx);
      const contentKey = buildTransactionContentKey(tx);
      const coveredByArchive =
        canonicalById.has(tx.id) ||
        (seqKey !== null && canonicalSeqKeys.has(seqKey)) ||
        canonicalContentKeys.has(contentKey);

      if (coveredByArchive) {
        matchedExistingCount++;
      } else {
        preservedOrphans.push(tx);
      }
    }

    const updatedRules: RulesConfig = {
      ...rules,
      importedFileTags,
      accountFileTags: rebuiltAccountFileTags,
    };

    const finalTransactions = this.engine
      .categorizeAll([...canonicalList, ...preservedOrphans], updatedRules)
      .sort(compareTransactionsByDateDesc);

    const removedDuplicates = Math.max(0, matchedExistingCount - canonicalList.length);
    const added = Math.max(0, canonicalList.length - matchedExistingCount + removedDuplicates);

    return {
      finalTransactions,
      updatedRules,
      added,
      removedDuplicates,
    };
  }
}
