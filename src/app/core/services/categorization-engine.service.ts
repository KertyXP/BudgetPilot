import { Injectable } from '@angular/core';
import {
  IbanGroup,
  IgnoredTransferRule,
  KeywordRule,
  RulesConfig,
  Transaction,
  UNCATEGORIZED_ID,
} from '../../models';

export interface ParetoGroup {
  key: string;
  groupType: 'iban' | 'iban_group' | 'keyword';
  iban?: string;
  /** Liste des IBAN regroupés (présent pour `groupType === 'iban_group'`) */
  ibans?: string[];
  /** Identifiant du groupe d'IBAN si `groupType === 'iban_group'` */
  ibanGroupId?: string;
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
   * Vrai si la transaction correspond à au moins une règle intercompte active.
   */
  isIgnoredTransfer(tx: Transaction, rules: RulesConfig): boolean {
    return this.findMatchingInterAccountRule(tx, rules) !== null;
  }

  /**
   * Retourne la première règle intercompte active correspondant à la transaction, ou `null`.
   */
  findMatchingInterAccountRule(tx: Transaction, rules: RulesConfig): IgnoredTransferRule | null {
    const interAccountRules = rules.ignoredTransferRules ?? [];
    if (interAccountRules.length === 0) return null;
    return interAccountRules.find((rule) => this.matchesIgnoredTransferRule(tx, rule)) ?? null;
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
   * Applique les règles de transfert ignoré, les groupes d'IBAN et la catégorisation à une transaction unique (fonction pure).
   * Ordre de priorité pour la catégorie :
   * 1. manualOverride (forcé manuellement)
   * 2. ibanRules (correspondance exacte sur IBAN normalisé, puis héritage depuis un autre IBAN du même groupe d'IBAN)
   * 3. keywordRules (regex ou sous-chaîne insensible à la casse/accents sur counterpartyName + " " + details)
   * 4. Non catégorisé (UNCATEGORIZED_ID)
   *
   * Si l'IBAN de la contrepartie appartient à un groupe d'IBAN (`ibanGroups`), le nom du groupe
   * est utilisé comme `merchantName` unifié afin de consolider le suivi des dépenses par commerçant.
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

    // 1. Règles IBAN (directe, puis héritée via le groupe d'IBAN si l'établissement a changé d'IBAN)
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

    // 2. Règles mots-clés / regex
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

    // 3. Non catégorisé
    return {
      ...tx,
      categoryId: UNCATEGORIZED_ID,
      merchantName: ibanGroup?.name || undefined,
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
   * - Regroupe par groupe d'IBAN personnalisé si défini, sinon par IBAN normalisé, sinon par motif nettoyé.
   * - Trie par montant total absolu décroissant.
   */
  buildParetoGroups(transactions: Transaction[], rules: RulesConfig): ParetoGroup[] {
    const validIds = new Set(rules.categories.map((c) => c.id));
    const uncategorized = transactions.filter(
      (tx) => !tx.ignoredTransfer && !this.isIgnoredTransfer(tx, rules) && this.isUncategorized(tx, validIds),
    );

    return this.buildTransactionGroups(uncategorized, rules.ibanGroups);
  }

  /**
   * Regroupe un ensemble quelconque de transactions par groupe d'IBAN (si `ibanGroups` est fourni),
   * sinon par IBAN de contrepartie (si présent) ou par motif nettoyé (pour les paiements carte),
   * trié par volume absolu décroissant.
   */
  buildTransactionGroups(transactions: Transaction[], ibanGroups?: IbanGroup[]): ParetoGroup[] {
    if (transactions.length === 0) {
      return [];
    }

    const groupByIban = new Map<string, IbanGroup>();
    if (ibanGroups && ibanGroups.length > 0) {
      for (const grp of ibanGroups) {
        for (const raw of grp.ibans) {
          const norm = normalizeIban(raw);
          if (norm) groupByIban.set(norm, grp);
        }
      }
    }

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
