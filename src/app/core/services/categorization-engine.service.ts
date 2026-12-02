import { Injectable } from '@angular/core';
import {
  IgnoredTransferRule,
  KeywordRule,
  RulesConfig,
  Transaction,
  UNCATEGORIZED_ID,
} from '../../models';

export interface ParetoGroup {
  key: string;
  groupType: 'iban' | 'keyword';
  iban?: string;
  /** IBAN propre détecté sur les transactions du groupe (utile pour ignorer un transfert) */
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

export function normalizeIban(iban: string | undefined | null): string {
  if (!iban) return '';
  return iban.replace(/\s+/g, '').toUpperCase();
}

/**
 * Normalise un texte pour la recherche par mot-clé :
 * supprime les accents/diacritiques, passe en minuscules et compresse les espaces.
 */
export function normalizeSearchText(text: string | undefined | null): string {
  if (!text) return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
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

export function toCleanMerchantName(raw: string): string {
  const cleaned = raw
    .replace(/\s+/g, ' ')
    .replace(/\b(S\.?A\.?|S\.?R\.?L\.?|S\.?P\.?R\.?L\.?|B\.?V\.?|N\.?V\.?|ASBL)\b/gi, '')
    .trim();
  if (!cleaned) return '';
  return cleaned
    .toLowerCase()
    .replace(/(^|[\s\-/'])([a-zà-öø-ÿ])/g, (_, sep: string, char: string) => sep + char.toUpperCase());
}

@Injectable({ providedIn: 'root' })
export class CategorizationEngineService {
  /**
   * Vérifie si une transaction correspond à une règle d'exclusion de transfert (source / destination).
   *
   * Important : lorsqu'un seul des deux champs (`source` ou `destination`) est renseigné,
   * la règle ne s'applique qu'à la CONTREPARTIE (`counterpartyIban` / `counterpartyName`),
   * jamais uniquement au compte propre (`accountIban`) — sinon ignorer les transferts vers un
   * second compte masquerait 100 % des opérations de ce second compte (salaire, paiements carte, etc.).
   */
  matchesIgnoredTransferRule(tx: Transaction, rule: IgnoredTransferRule): boolean {
    if (rule.enabled === false) {
      return false;
    }

    const srcPattern = (rule.source ?? '').trim();
    const dstPattern = (rule.destination ?? '').trim();
    if (!srcPattern && !dstPattern) {
      return false;
    }

    const ep = getTransactionTransferEndpoints(tx);

    // Cas 1 : les deux extrémités sont renseignées -> correspondance exacte Source -> Destination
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

    // Cas 2 : une seule extrémité est renseignée -> ne matcher que la contrepartie
    const cpIban = normalizeIban(tx.counterpartyIban) || undefined;
    const cpName = tx.counterpartyName?.trim() || undefined;
    const isOutgoing = tx.amount < 0;

    if (dstPattern) {
      // Destination renseignée : contrepartie en sortie (amount < 0), ou en entrée si bidirectionnel
      if (isOutgoing && this.matchesEndpoint(dstPattern, cpIban, cpName)) {
        return true;
      }
      if (rule.bidirectional && !isOutgoing && this.matchesEndpoint(dstPattern, cpIban, cpName)) {
        return true;
      }
      return false;
    }

    // Source renseignée : contrepartie en entrée (amount >= 0), ou en sortie si bidirectionnel
    if (!isOutgoing && this.matchesEndpoint(srcPattern, cpIban, cpName)) {
      return true;
    }
    if (rule.bidirectional && isOutgoing && this.matchesEndpoint(srcPattern, cpIban, cpName)) {
      return true;
    }

    return false;
  }

  /**
   * Vrai si la transaction correspond à au moins une règle de transfert ignoré active.
   */
  isIgnoredTransfer(tx: Transaction, rules: RulesConfig): boolean {
    const ignoredRules = rules.ignoredTransferRules ?? [];
    if (ignoredRules.length === 0) return false;
    return ignoredRules.some((rule) => this.matchesIgnoredTransferRule(tx, rule));
  }

  /**
   * Vérifie si une transaction correspond à une règle mot-clé ou regex.
   * Pour les mots-clés simples : insensible à la casse, aux accents et aux espaces multiples,
   * et tolère les codes postaux / numéros de magasin (3+ chiffres) insérés dans le libellé.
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

    // Tolère les codes postaux / numéros de magasin (ex: "INTERMARCHE NANINNE 5100 NAMUR" vs "INTERMARCHE NANINNE NAMUR")
    const normHaystackWithoutNumbers = normalizeSearchText(haystack.replace(/\b\d{3,}\b/g, ' '));
    return normHaystackWithoutNumbers.includes(normPattern);
  }

  /**
   * Applique les règles de transfert ignoré et de catégorisation à une transaction unique (fonction pure).
   * Ordre de priorité pour la catégorie :
   * 1. manualOverride (forcé manuellement)
   * 2. ibanRules (correspondance exacte sur IBAN normalisé)
   * 3. keywordRules (regex ou sous-chaîne insensible à la casse/accents sur counterpartyName + " " + details)
   * 4. Non catégorisé (UNCATEGORIZED_ID)
   */
  categorizeTransaction(tx: Transaction, rules: RulesConfig): Transaction {
    const validCategoryIds = new Set(rules.categories.map((c) => c.id));
    const ignoredTransfer = this.isIgnoredTransfer(tx, rules);

    if (tx.manualOverride && tx.categoryId && validCategoryIds.has(tx.categoryId)) {
      return { ...tx, ignoredTransfer };
    }

    // 1. Règles IBAN
    const normIban = normalizeIban(tx.counterpartyIban);
    if (normIban) {
      const ibanRule = this.findIbanRule(normIban, rules);
      if (ibanRule && validCategoryIds.has(ibanRule.categoryId)) {
        return {
          ...tx,
          categoryId: ibanRule.categoryId,
          merchantName: ibanRule.merchant || tx.counterpartyName || undefined,
          manualOverride: false,
          ignoredTransfer,
        };
      }
    }

    // 2. Règles mots-clés / regex
    for (const rule of rules.keywordRules) {
      if (!rule.pattern || !validCategoryIds.has(rule.categoryId)) continue;

      if (this.matchesKeywordRule(tx, rule)) {
        return {
          ...tx,
          categoryId: rule.categoryId,
          merchantName: rule.merchant || tx.counterpartyName || undefined,
          manualOverride: false,
          ignoredTransfer,
        };
      }
    }

    // 3. Non catégorisé
    return {
      ...tx,
      categoryId: UNCATEGORIZED_ID,
      merchantName: undefined,
      manualOverride: false,
      ignoredTransfer,
    };
  }

  /**
   * Recatégorise tout le jeu de transactions à partir de la configuration de règles.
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
   * Construit les groupes Pareto (80/20) des transactions non catégorisées (hors transferts ignorés) :
   * - Regroupe par IBAN normalisé si disponible, sinon par nom de contrepartie / motif nettoyé.
   * - Trie par montant total absolu décroissant.
   */
  buildParetoGroups(transactions: Transaction[], rules: RulesConfig): ParetoGroup[] {
    const validIds = new Set(rules.categories.map((c) => c.id));
    const uncategorized = transactions.filter(
      (tx) => !tx.ignoredTransfer && !this.isIgnoredTransfer(tx, rules) && this.isUncategorized(tx, validIds),
    );

    return this.buildTransactionGroups(uncategorized);
  }

  /**
   * Regroupe un ensemble quelconque de transactions par IBAN de contrepartie (si présent)
   * ou par motif nettoyé (pour les paiements carte), trié par volume absolu décroissant.
   */
  buildTransactionGroups(transactions: Transaction[]): ParetoGroup[] {
    if (transactions.length === 0) {
      return [];
    }

    const bucketMap = new Map<
      string,
      {
        groupType: 'iban' | 'keyword';
        iban?: string;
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
          sampleAccountIban: bucket.sampleAccountIban,
          displayLabel: bucket.displayLabel,
          suggestedPattern: bucket.suggestedPattern,
          suggestedMerchant: toCleanMerchantName(bucket.displayLabel) || bucket.displayLabel,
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
   * Génère une proposition dédupliquée de règles (IBAN + mots-clés) à partir d'une sélection
   * de transactions (ex : plusieurs IBAN de restaurants ou pharmacies cochés ensemble).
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
        return {
          id: group.key,
          enabled: true,
          ruleType: 'iban',
          iban: group.iban,
          pattern: group.iban,
          isRegex: false,
          merchant: existingIbanRule?.merchant || group.suggestedMerchant,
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
   * Extrait un motif stable (et garanti d'être une vraie sous-chaîne du libellé)
   * pour regrouper les paiements par carte / sans IBAN
   * (ex: "INTERMARCHE NANINNE 5100 NAMUR" -> "INTERMARCHE NANINNE").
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
    if (!details) return 'Opération sans libellé';

    // Ne retire que les préfixes/suffixes techniques Fortis (jamais au milieu)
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
