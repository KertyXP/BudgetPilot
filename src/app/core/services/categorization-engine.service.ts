import { Injectable } from '@angular/core';
import {
  Category,
  IbanGroup,
  IgnoredTransferRule,
  KeywordRule,
  RulesConfig,
  Transaction,
  UNCATEGORIZED_ID,
  buildIbanGroupMap,
  formatIban,
  normalizeIban,
  normalizeSearchText,
  toCleanMerchantName,
} from '../../models';

export { normalizeIban, normalizeSearchText, toCleanMerchantName } from '../../models';

export interface ParetoGroup {
  key: string;
  groupType: 'iban' | 'iban_group' | 'keyword';
  iban?: string;
  /** List of grouped IBANs (present when `groupType === 'iban_group'`) */
  ibans?: string[];
  /** IBAN group identifier when `groupType === 'iban_group'` */
  ibanGroupId?: string;
  /** Own IBAN detected on group transactions (useful for ignoring a transfer) */
  sampleAccountIban?: string;
  displayLabel: string;
  suggestedPattern: string;
  suggestedMerchant: string;
  transactions: Transaction[];
  count: number;
  totalSignedAmount: number;
  totalAbsAmount: number;
  sharePct: number;
  cumulativeSharePct: number;
  sampleDetails: string[];
  dateRange: { min: string; max: string };
}

export interface BatchRuleEntry {
  ruleType: 'iban' | 'keyword';
  pattern: string;
  isRegex?: boolean;
  merchant: string;
  categoryId: string;
}

export interface ProposedRuleDraft {
  id: string;
  enabled: boolean;
  ruleType: 'iban' | 'keyword';
  iban?: string;
  pattern: string;
  isRegex: boolean;
  merchant: string;
  selectedTxCount: number;
  alreadyExists: boolean;
  sampleLabel: string;
}

export interface TransactionTransferEndpoints {
  sourceIban?: string;
  sourceName?: string;
  destinationIban?: string;
  destinationName?: string;
}

export function getTransactionTransferEndpoints(tx: Transaction): TransactionTransferEndpoints {
  const ownIban = normalizeIban(tx.accountIban) || undefined;
  const cpIban = normalizeIban(tx.counterpartyIban) || undefined;
  const cpName = tx.counterpartyName?.trim() || undefined;

  if (tx.amount < 0) {
    return {
      sourceIban: ownIban,
      destinationIban: cpIban,
      destinationName: cpName,
    };
  }

  return {
    sourceIban: cpIban,
    sourceName: cpName,
    destinationIban: ownIban,
  };
}

@Injectable({ providedIn: 'root' })
export class CategorizationEngineService {
  /**
   * Checks whether a transaction matches an ignored-transfer rule (source / destination).
   *
   * Important: when only one of the two fields (`source` or `destination`) is provided,
   * the rule only matches the COUNTERPARTY (`counterpartyIban` / `counterpartyName`),
   * never solely the own account (`accountIban`) — otherwise ignoring transfers to a
   * second account would hide 100% of that second account's transactions (salary, card payments, etc.).
   */
  matchesIgnoredTransferRule(tx: Transaction, rule: IgnoredTransferRule): boolean {
    if (rule.enabled === false) {
      return false;
    }

    const kwPattern = (rule.keyword ?? '').trim();
    if (kwPattern) {
      return this.matchesKeywordRule(tx, {
        pattern: kwPattern,
        isRegex: Boolean(rule.isRegex),
      });
    }

    const srcPattern = (rule.source ?? '').trim();
    const dstPattern = (rule.destination ?? '').trim();
    if (!srcPattern && !dstPattern) {
      return false;
    }

    const ep = getTransactionTransferEndpoints(tx);

    // Case 1: both endpoints provided -> exact Source -> Destination match
    if (srcPattern && dstPattern) {
      const forward =
        this.matchesEndpoint(srcPattern, ep.sourceIban, ep.sourceName) &&
        this.matchesEndpoint(dstPattern, ep.destinationIban, ep.destinationName);

      if (forward) {
        return true;
      }

      if (rule.bidirectional) {
        return (
          this.matchesEndpoint(dstPattern, ep.sourceIban, ep.sourceName) &&
          this.matchesEndpoint(srcPattern, ep.destinationIban, ep.destinationName)
        );
      }

      return false;
    }

    // Case 2: only one endpoint provided -> match counterparty only
    const cpIban = normalizeIban(tx.counterpartyIban) || undefined;
    const cpName = tx.counterpartyName?.trim() || undefined;
    const isOutgoing = tx.amount < 0;

    if (dstPattern) {
      // Destination provided: outgoing counterparty (amount < 0), or incoming if bidirectional
      if (isOutgoing && this.matchesEndpoint(dstPattern, cpIban, cpName)) {
        return true;
      }
      if (rule.bidirectional && !isOutgoing && this.matchesEndpoint(dstPattern, cpIban, cpName)) {
        return true;
      }
      return false;
    }

    // Source provided: incoming counterparty (amount >= 0), or outgoing if bidirectional
    if (!isOutgoing && this.matchesEndpoint(srcPattern, cpIban, cpName)) {
      return true;
    }
    if (rule.bidirectional && isOutgoing && this.matchesEndpoint(srcPattern, cpIban, cpName)) {
      return true;
    }

    return false;
  }

  /**
   * True if the transaction matches at least one active inter-account rule.
   */
  isIgnoredTransfer(tx: Transaction, rules: RulesConfig): boolean {
    return this.findMatchingInterAccountRule(tx, rules) !== null;
  }

  /**
   * Returns the first active inter-account rule matching the transaction, or `null`.
   */
  findMatchingInterAccountRule(tx: Transaction, rules: RulesConfig): IgnoredTransferRule | null {
    const interAccountRules = rules.ignoredTransferRules ?? [];
    if (interAccountRules.length === 0) return null;
    return interAccountRules.find((rule) => this.matchesIgnoredTransferRule(tx, rule)) ?? null;
  }

  /**
   * Checks whether a transaction matches a keyword or regex rule.
   * For plain keywords: case-, accent-, and multi-space-insensitive,
   * and tolerates postal codes / store numbers (3+ digits) inserted in the label.
   */
  matchesKeywordRule(
    tx: Transaction,
    rule: Pick<KeywordRule, 'pattern' | 'isRegex'>,
  ): boolean {
    const rawPattern = (rule.pattern ?? '').trim();
    if (!rawPattern) return false;

    const haystack = `${tx.counterpartyName ?? ''} ${tx.details ?? ''}`.trim();

    if (rule.isRegex) {
      try {
        const regex = new RegExp(rawPattern, 'i');
        return regex.test(haystack) || regex.test(normalizeSearchText(haystack));
      } catch {
        return false;
      }
    }

    const normPattern = normalizeSearchText(rawPattern);
    if (!normPattern) return false;

    const normHaystack = normalizeSearchText(haystack);
    if (normHaystack.includes(normPattern)) {
      return true;
    }

    // Tolerate postal codes / store numbers (e.g., "INTERMARCHE NANINNE 5100 NAMUR" vs "INTERMARCHE NANINNE NAMUR")
    const normHaystackWithoutNumbers = normalizeSearchText(haystack.replace(/\b\d{3,}\b/g, ' '));
    return normHaystackWithoutNumbers.includes(normPattern);
  }

  /**
   * Applies ignored-transfer rules, IBAN groups, and categorization to a single transaction (pure function).
   * Category priority order:
   * 1. manualOverride (manually forced)
   * 2. ibanRules (exact match on normalized IBAN, then inherited from another IBAN in the same IBAN group)
   * 3. keywordRules (regex or case/accent-insensitive substring on counterpartyName + " " + details)
   * 4. Uncategorized (UNCATEGORIZED_ID)
   *
   * If the counterparty IBAN belongs to an IBAN group (`ibanGroups`), the group name
   * is used as the unified `merchantName` to consolidate spending tracking per merchant.
   */
  categorizeTransaction(tx: Transaction, rules: RulesConfig): Transaction {
    const validCategoryIds = new Set(rules.categories.map((c) => c.id));
    const ignoredTransfer = this.isIgnoredTransfer(tx, rules);
    const normIban = normalizeIban(tx.counterpartyIban);
    const ibanGroup = normIban ? this.findIbanGroup(normIban, rules.ibanGroups) : undefined;

    if (tx.manualOverride && tx.categoryId && validCategoryIds.has(tx.categoryId)) {
      return {
        ...tx,
        merchantName: ibanGroup?.name || tx.merchantName,
        ignoredTransfer,
      };
    }

    // 1. IBAN rules (direct, then inherited via IBAN group if the merchant changed IBAN)
    if (normIban) {
      const ibanRule = this.findIbanRule(normIban, rules);
      if (ibanRule && validCategoryIds.has(ibanRule.categoryId)) {
        return {
          ...tx,
          categoryId: ibanRule.categoryId,
          merchantName: ibanGroup?.name || ibanRule.merchant || tx.counterpartyName || undefined,
          manualOverride: false,
          ignoredTransfer,
        };
      }

      if (ibanGroup) {
        for (const siblingIban of ibanGroup.ibans) {
          const normSibling = normalizeIban(siblingIban);
          if (!normSibling || normSibling === normIban) continue;
          const siblingRule = this.findIbanRule(normSibling, rules);
          if (siblingRule && validCategoryIds.has(siblingRule.categoryId)) {
            return {
              ...tx,
              categoryId: siblingRule.categoryId,
              merchantName: ibanGroup.name,
              manualOverride: false,
              ignoredTransfer,
            };
          }
        }
      }
    }

    // 2. Keyword / regex rules
    for (const rule of rules.keywordRules) {
      if (!rule.pattern || !validCategoryIds.has(rule.categoryId)) continue;

      if (this.matchesKeywordRule(tx, rule)) {
        return {
          ...tx,
          categoryId: rule.categoryId,
          merchantName: ibanGroup?.name || rule.merchant || tx.counterpartyName || undefined,
          manualOverride: false,
          ignoredTransfer,
        };
      }
    }

    // 3. Uncategorized
    return {
      ...tx,
      categoryId: UNCATEGORIZED_ID,
      merchantName: ibanGroup?.name || undefined,
      manualOverride: false,
      ignoredTransfer,
    };
  }

  /**
   * Recategorizes the entire transaction set from the rules configuration.
   */
  categorizeAll(transactions: Transaction[], rules: RulesConfig): Transaction[] {
    return transactions.map((tx) => this.categorizeTransaction(tx, rules));
  }

  isUncategorized(tx: Transaction, validCategoryIds?: Set<string>): boolean {
    if (tx.ignoredTransfer) {
      return false;
    }
    if (!tx.categoryId || tx.categoryId === UNCATEGORIZED_ID) {
      return true;
    }
    if (validCategoryIds && !validCategoryIds.has(tx.categoryId)) {
      return true;
    }
    return false;
  }

  /**
   * Builds Pareto (80/20) groups of uncategorized transactions (excluding ignored transfers):
   * - Groups by custom IBAN group if defined, else by normalized IBAN, else by cleaned stem.
   * - Sorts by descending absolute total amount.
   */
  buildParetoGroups(transactions: Transaction[], rules: RulesConfig): ParetoGroup[] {
    const validIds = new Set(rules.categories.map((c) => c.id));
    const uncategorized = transactions.filter(
      (tx) => !tx.ignoredTransfer && !this.isIgnoredTransfer(tx, rules) && this.isUncategorized(tx, validIds),
    );

    return this.buildTransactionGroups(uncategorized, rules.ibanGroups);
  }

  /**
   * Groups any set of transactions by IBAN group (if `ibanGroups` is provided),
   * otherwise by counterparty IBAN (if present) or by cleaned stem (for card payments),
   * sorted by descending absolute volume.
   */
  buildTransactionGroups(transactions: Transaction[], ibanGroups?: IbanGroup[]): ParetoGroup[] {
    if (transactions.length === 0) {
      return [];
    }

    const groupByIban = buildIbanGroupMap(ibanGroups);

    const bucketMap = new Map<
      string,
      {
        groupType: 'iban' | 'iban_group' | 'keyword';
        iban?: string;
        ibans?: Set<string>;
        ibanGroupId?: string;
        sampleAccountIban?: string;
        displayLabel: string;
        suggestedPattern: string;
        transactions: Transaction[];
      }
    >();

    for (const tx of transactions) {
      const normIban = normalizeIban(tx.counterpartyIban);
      const normAccount = normalizeIban(tx.accountIban) || undefined;

      if (normIban) {
        const customGroup = groupByIban.get(normIban);
        if (customGroup) {
          const key = `iban_group:${customGroup.id}`;
          const existing = bucketMap.get(key);
          if (existing) {
            existing.transactions.push(tx);
            existing.ibans?.add(normIban);
            if (!existing.sampleAccountIban && normAccount) {
              existing.sampleAccountIban = normAccount;
            }
          } else {
            const groupIbans = new Set<string>(
              customGroup.ibans.map((i) => normalizeIban(i)).filter(Boolean),
            );
            groupIbans.add(normIban);
            bucketMap.set(key, {
              groupType: 'iban_group',
              ibanGroupId: customGroup.id,
              ibans: groupIbans,
              sampleAccountIban: normAccount,
              displayLabel: customGroup.name,
              suggestedPattern: normIban,
              transactions: [tx],
            });
          }
          continue;
        }

        const key = `iban:${normIban}`;
        const existing = bucketMap.get(key);
        if (existing) {
          existing.transactions.push(tx);
          if (!existing.displayLabel && tx.counterpartyName) {
            existing.displayLabel = tx.counterpartyName;
          }
          if (!existing.sampleAccountIban && normAccount) {
            existing.sampleAccountIban = normAccount;
          }
        } else {
          bucketMap.set(key, {
            groupType: 'iban',
            iban: normIban,
            sampleAccountIban: normAccount,
            displayLabel: tx.counterpartyName?.trim() || normIban,
            suggestedPattern: normIban,
            transactions: [tx],
          });
        }
      } else {
        const stem = this.extractGroupStem(tx);
        const key = `kw:${stem.toLowerCase()}`;
        const existing = bucketMap.get(key);
        if (existing) {
          existing.transactions.push(tx);
          if (!existing.sampleAccountIban && normAccount) {
            existing.sampleAccountIban = normAccount;
          }
        } else {
          bucketMap.set(key, {
            groupType: 'keyword',
            sampleAccountIban: normAccount,
            displayLabel: stem,
            suggestedPattern: stem,
            transactions: [tx],
          });
        }
      }
    }

    const totalVolumeAbs = transactions.reduce((sum, tx) => sum + Math.abs(tx.amount), 0);

    const groups: ParetoGroup[] = Array.from(bucketMap.entries())
      .map(([key, bucket]) => {
        const totalSignedAmount = bucket.transactions.reduce((sum, t) => sum + t.amount, 0);
        const totalAbsAmount = bucket.transactions.reduce((sum, t) => sum + Math.abs(t.amount), 0);
        const sampleDetails = Array.from(
          new Set(
            bucket.transactions
              .map((t) => t.details?.trim() || t.counterpartyName?.trim() || '')
              .filter(Boolean),
          ),
        ).slice(0, 4);

        const dates = bucket.transactions.map((t) => t.date).sort();
        const sharePct = totalVolumeAbs > 0 ? (totalAbsAmount / totalVolumeAbs) * 100 : 0;

        return {
          key,
          groupType: bucket.groupType,
          iban: bucket.iban,
          ibans: bucket.ibans ? Array.from(bucket.ibans).sort() : undefined,
          ibanGroupId: bucket.ibanGroupId,
          sampleAccountIban: bucket.sampleAccountIban,
          displayLabel: bucket.displayLabel,
          suggestedPattern: bucket.suggestedPattern,
          suggestedMerchant:
            bucket.groupType === 'iban_group'
              ? bucket.displayLabel
              : toCleanMerchantName(bucket.displayLabel) || bucket.displayLabel,
          transactions: bucket.transactions,
          count: bucket.transactions.length,
          totalSignedAmount,
          totalAbsAmount,
          sharePct,
          cumulativeSharePct: 0,
          sampleDetails,
          dateRange: {
            min: dates[0] ?? '',
            max: dates[dates.length - 1] ?? '',
          },
        };
      })
      .sort((a, b) => b.totalAbsAmount - a.totalAbsAmount);

    let running = 0;
    for (const g of groups) {
      running += g.sharePct;
      g.cumulativeSharePct = Math.min(100, running);
    }

    return groups;
  }

  /**
   * Generates a deduplicated set of rule drafts (IBAN + keywords) from a selection
   * of transactions (e.g., multiple restaurant or pharmacy IBANs checked together).
   */
  buildRuleDraftsFromTransactions(
    transactions: Transaction[],
    existingRules: RulesConfig,
  ): ProposedRuleDraft[] {
    const groups = this.buildTransactionGroups(transactions);
    const existingKeywordPatterns = new Set(
      existingRules.keywordRules
        .filter((r) => !r.isRegex)
        .map((r) => normalizeSearchText(r.pattern)),
    );

    return groups.map((group) => {
      if (group.groupType === 'iban' && group.iban) {
        const existingIbanRule = this.findIbanRule(group.iban, existingRules);
        const ibanGroup = this.findIbanGroup(group.iban, existingRules.ibanGroups);
        return {
          id: group.key,
          enabled: true,
          ruleType: 'iban',
          iban: group.iban,
          pattern: group.iban,
          isRegex: false,
          merchant: ibanGroup?.name || existingIbanRule?.merchant || group.suggestedMerchant,
          selectedTxCount: group.count,
          alreadyExists: Boolean(existingIbanRule),
          sampleLabel: group.displayLabel,
        };
      }

      const normStem = normalizeSearchText(group.suggestedPattern);
      return {
        id: group.key,
        enabled: true,
        ruleType: 'keyword',
        pattern: group.suggestedPattern,
        isRegex: false,
        merchant: group.suggestedMerchant,
        selectedTxCount: group.count,
        alreadyExists: existingKeywordPatterns.has(normStem),
        sampleLabel: group.displayLabel,
      };
    });
  }

  findIbanGroup(normIban: string, ibanGroups?: IbanGroup[]): IbanGroup | undefined {
    if (!normIban || !ibanGroups || ibanGroups.length === 0) return undefined;
    const target = normalizeIban(normIban);
    if (!target) return undefined;
    return ibanGroups.find((g) => g.ibans.some((i) => normalizeIban(i) === target));
  }

  /**
   * Returns a human-readable explanation of which rule (or manual override)
   * determined a transaction's current category.
   */
  explainCategorization(
    tx: Transaction,
    rules: RulesConfig,
    catMap: Map<string, Category>,
  ): string {
    if (tx.manualOverride) {
      return 'Category manually overridden on this transaction';
    }

    const normIban = normalizeIban(tx.counterpartyIban);
    if (normIban) {
      const directRule = this.findIbanRule(normIban, rules);
      if (directRule && catMap.has(directRule.categoryId)) {
        return `IBAN rule (${formatIban(normIban)})`;
      }

      const grp = this.findIbanGroup(normIban, rules.ibanGroups);
      if (grp) {
        for (const sibling of grp.ibans) {
          const normSibling = normalizeIban(sibling);
          if (!normSibling || normSibling === normIban) continue;
          const siblingRule = this.findIbanRule(normSibling, rules);
          if (siblingRule && catMap.has(siblingRule.categoryId)) {
            return `Inherited via IBAN group "${grp.name}"`;
          }
        }
      }
    }

    for (const kw of rules.keywordRules) {
      if (kw.pattern && catMap.has(kw.categoryId) && this.matchesKeywordRule(tx, kw)) {
        return `${kw.isRegex ? 'Regex' : 'Keyword'} rule "${kw.pattern}"`;
      }
    }

    return 'Uncategorized';
  }

  private matchesEndpoint(pattern: string, iban?: string, name?: string): boolean {
    if (!pattern) return true;
    const normPattern = normalizeIban(pattern);
    if (iban && normalizeIban(iban) === normPattern) {
      return true;
    }
    if (name && name.toLowerCase().includes(pattern.toLowerCase())) {
      return true;
    }
    return false;
  }

  private findIbanRule(normIban: string, rules: RulesConfig) {
    if (rules.ibanRules[normIban]) {
      return rules.ibanRules[normIban];
    }
    for (const [k, v] of Object.entries(rules.ibanRules)) {
      if (normalizeIban(k) === normIban) {
        return v;
      }
    }
    return undefined;
  }

  /**
   * Extracts a stable pattern (guaranteed to be a real substring of the label)
   * to group card / non-IBAN payments
   * (e.g., "INTERMARCHE NANINNE 5100 NAMUR" -> "INTERMARCHE NANINNE").
   */
  extractGroupStem(tx: Transaction): string {
    const rawName = (tx.counterpartyName ?? '').replace(/\s+/g, ' ').trim();
    if (rawName) {
      const beforeLongDigits = rawName.split(/\s+\d{3,}\b/)[0]?.trim() ?? '';
      if (beforeLongDigits.length >= 6) {
        return beforeLongDigits;
      }
      return rawName;
    }

    const details = (tx.details ?? '').replace(/\s+/g, ' ').trim();
    if (!details) return 'Unlabeled transaction';

    // Only strip Fortis technical prefixes/suffixes (never in the middle)
    const cleaned = details
      .replace(
        /^(PAIEMENT AVEC LA CARTE DE DEBIT|PAIEMENT PAR CARTE|PAIEMENT SANS CONTACT|BETALING MET DEBETKAART|BETALING MET KAART|PAIEMENT BANCONTACT|PAIEMENT MAESTRO|PAIEMENT VISA DEBIT|RETRAIT D['’]ESPECES|DOMICILIATION EUROPEENNE|VIREMENT EN EUROS|ORDRE PERMANENT|FRAIS)\s*/gi,
        '',
      )
      .replace(/^(?:NUM[EÉ]RO|NUMMER|CARD)\s+(?:[0-9X*]{4}\s+){2,3}[0-9X*]{4}\s*/i, '')
      .replace(/\s+REFERENCE\s+BANQUE\s*:.*$/i, '')
      .replace(/\s+BANKREFERENTIE\s*:.*$/i, '')
      .replace(/\s+DATE\s+VALEUR\s*:.*$/i, '')
      .replace(/\s+VALUTADATUM\s*:.*$/i, '')
      .replace(/\s+\d{2}[/.-]\d{2}[/.-]\d{2,4}\b.*$/i, '')
      .replace(/\s+(?:BANCONTACT|VISA|MAESTRO|MASTERCARD|DEBIT)\b.*$/i, '')
      .trim();

    if (cleaned.length >= 2) {
      const beforeLongDigits = cleaned.split(/\s+\d{3,}\b/)[0]?.trim() ?? '';
      if (beforeLongDigits.length >= 6) {
        return beforeLongDigits;
      }
      return cleaned.slice(0, 50).trim();
    }

    return details.slice(0, 32).trim();
  }
}
