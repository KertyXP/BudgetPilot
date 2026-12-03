import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Category,
  DriveConflictError,
  DriveDataFileType,
  DriveProject,
  FileTag,
  IbanGroup,
  IgnoredTransferRule,
  KeywordRule,
  ProjectFiles,
  RulesConfig,
  Transaction,
  TransactionsFile,
  UNCATEGORIZED_ID,
  buildCategoryTree,
  compareTransactionsByDateDesc,
  createDefaultRulesConfig,
  flattenCategoryTree,
  getCategoryEffectiveColor,
  getCategoryFullLabel,
} from '../../models';
import { GoogleDriveService } from '../drive/google-drive.service';
import {
  BatchRuleEntry,
  CategorizationEngineService,
  normalizeIban,
  normalizeSearchText,
} from './categorization-engine.service';
import { ToastService } from './toast.service';

const LAST_PROJECT_STORAGE_KEY = 'budgetpilot_last_project_id';

export interface DriveConflictState {
  fileType: DriveDataFileType;
  localModifiedTime: string;
  remoteModifiedTime: string;
  forceAction: () => Promise<void>;
}

@Injectable({ providedIn: 'root' })
export class BudgetStateService {
  private readonly drive = inject(GoogleDriveService);
  private readonly engine = inject(CategorizationEngineService);
  private readonly toast = inject(ToastService);

  private readonly _projects = signal<DriveProject[]>([]);
  private readonly _isLoadingProjects = signal<boolean>(false);
  private readonly _projectFiles = signal<ProjectFiles | null>(null);
  private readonly _rules = signal<RulesConfig>(createDefaultRulesConfig());
  private readonly _transactions = signal<Transaction[]>([]);
  private readonly _isLoadingProject = signal<boolean>(false);
  private readonly _isSaving = signal<boolean>(false);
  private readonly _syncError = signal<string | null>(null);
  private readonly _conflict = signal<DriveConflictState | null>(null);

  readonly projects = this._projects.asReadonly();
  readonly isLoadingProjects = this._isLoadingProjects.asReadonly();
  readonly projectFiles = this._projectFiles.asReadonly();
  readonly activeProject = computed(() => this._projectFiles()?.project ?? null);
  readonly rules = this._rules.asReadonly();
  readonly transactions = this._transactions.asReadonly();
  readonly isLoadingProject = this._isLoadingProject.asReadonly();
  readonly isSaving = this._isSaving.asReadonly();
  readonly syncError = this._syncError.asReadonly();
  readonly conflict = this._conflict.asReadonly();

  readonly categoryMap = computed(() => {
    const map = new Map<string, Category>();
    for (const c of this._rules().categories) {
      map.set(c.id, c);
    }
    return map;
  });

  readonly categoryTree = computed(() => buildCategoryTree(this._rules().categories));

  readonly flatCategoryOptions = computed(() => flattenCategoryTree(this.categoryTree()));

  readonly level1Categories = computed(() => this.categoryTree().map((node) => node.category));

  readonly fileTags = computed<FileTag[]>(() => this._rules().fileTags ?? []);

  readonly ibanGroups = computed<IbanGroup[]>(() => this._rules().ibanGroups ?? []);

  readonly ibanGroupByIban = computed(() => {
    const map = new Map<string, IbanGroup>();
    for (const grp of this.ibanGroups()) {
      for (const raw of grp.ibans) {
        const norm = normalizeIban(raw);
        if (norm) map.set(norm, grp);
      }
    }
    return map;
  });

  readonly importedFileTags = computed<Record<string, string>>(
    () => this._rules().importedFileTags ?? {},
  );

  readonly accountFileTags = computed<Record<string, string>>(
    () => this._rules().accountFileTags ?? {},
  );

  readonly fileTagMap = computed(() => {
    const map = new Map<string, FileTag>();
    for (const tag of this.fileTags()) {
      map.set(tag.id, tag);
    }
    return map;
  });

  readonly activeTransactions = computed(() =>
    this._transactions().filter((tx) => !tx.ignoredTransfer),
  );

  readonly ignoredTransactions = computed(() =>
    this._transactions().filter((tx) => Boolean(tx.ignoredTransfer)),
  );

  readonly ignoredCount = computed(() => this.ignoredTransactions().length);

  /** Nombre de transactions existantes auxquelles il manque `accountIban` ou `sourceFileId` */
  readonly legacyMetadataMissingCount = computed(
    () => this._transactions().filter((tx) => !tx.accountIban || !tx.sourceFileId).length,
  );

  /**
   * Détecte les doublons corrompus (ex. même opération présente deux fois avec des `accountIban`
   * ou IDs différents suite à un ancien import sans IBAN de compte).
   */
  readonly suspectedDuplicateCount = computed(() => {
    const seenSeq = new Set<string>();
    const seenUnnumbered = new Map<string, Set<string>>();
    let duplicates = 0;

    for (const tx of this._transactions()) {
      const seqKey = this.buildLegacySeqKey(tx);
      if (seqKey) {
        if (seenSeq.has(seqKey)) {
          duplicates++;
        } else {
          seenSeq.add(seqKey);
        }
      } else {
        const contentKey = this.buildContentMatchKey(tx);
        const ibanKey = normalizeIban(tx.accountIban) || '__none__';
        const ibans = seenUnnumbered.get(contentKey);
        if (ibans) {
          // Même opération exacte présente à la fois sans IBAN et avec IBAN -> doublon legacy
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
  });

  /** Liste des comptes (IBAN propres + IBAN contreparties) détectés dans les transactions */
  readonly detectedIbans = computed(() => {
    const ownIbans = new Set<string>();
    const counterparties = new Map<string, string>();

    for (const tx of this._transactions()) {
      const own = normalizeIban(tx.accountIban);
      if (own) ownIbans.add(own);
      const cp = normalizeIban(tx.counterpartyIban);
      if (cp && !counterparties.has(cp)) {
        counterparties.set(cp, tx.merchantName || tx.counterpartyName || cp);
      }
    }

    return {
      own: Array.from(ownIbans).sort(),
      counterparties: Array.from(counterparties.entries())
        .map(([iban, label]) => ({ iban, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    };
  });

  readonly uncategorizedTransactions = computed(() => {
    const validIds = new Set(this._rules().categories.map((c) => c.id));
    return this.activeTransactions().filter((tx) => this.engine.isUncategorized(tx, validIds));
  });

  readonly uncategorizedCount = computed(() => this.uncategorizedTransactions().length);

  readonly categorizationRate = computed(() => {
    const total = this.activeTransactions().length;
    if (total === 0) return 100;
    const categorized = total - this.uncategorizedCount();
    return Math.round((categorized / total) * 1000) / 10;
  });

  readonly paretoGroups = computed(() =>
    this.engine.buildParetoGroups(this._transactions(), this._rules()),
  );

  getCategoryFullLabel(categoryId?: string, fallback = 'Non catégorisé'): string {
    return getCategoryFullLabel(categoryId, this.categoryMap(), fallback);
  }

  getCategoryColor(categoryId?: string, fallback = '#94a3b8'): string {
    return getCategoryEffectiveColor(categoryId, this.categoryMap(), fallback);
  }

  getIbanGroupForIban(iban?: string | null): IbanGroup | null {
    const norm = normalizeIban(iban);
    if (!norm) return null;
    return this.ibanGroupByIban().get(norm) ?? null;
  }

  /**
   * Retourne le tag de fichier (nom + couleur) associé à une transaction :
   * 1. via `tx.sourceFileId` -> `importedFileTags`
   * 2. repli via `tx.accountIban` -> `accountFileTags` (pour les transactions déjà importées)
   */
  getTransactionFileTag(tx: Transaction): FileTag | null {
    const tagMap = this.fileTagMap();
    if (tagMap.size === 0) return null;

    if (tx.sourceFileId) {
      const tagId = this.importedFileTags()[tx.sourceFileId];
      if (tagId && tagMap.has(tagId)) {
        return tagMap.get(tagId) ?? null;
      }
    }

    const normAccount = normalizeIban(tx.accountIban);
    if (normAccount) {
      const tagId = this.accountFileTags()[normAccount];
      if (tagId && tagMap.has(tagId)) {
        return tagMap.get(tagId) ?? null;
      }
    }

    return null;
  }

  async loadProjects(): Promise<DriveProject[]> {
    this._isLoadingProjects.set(true);
    this._syncError.set(null);
    try {
      const list = await this.drive.listProjects();
      this._projects.set(list);
      return list;
    } catch (err) {
      const msg = this.extractError(err, 'Impossible de lister vos projets Google Drive.');
      this._syncError.set(msg);
      this.toast.error('Erreur Google Drive', msg);
      throw err;
    } finally {
      this._isLoadingProjects.set(false);
    }
  }

  async createAndOpenProject(name: string): Promise<DriveProject> {
    this._isLoadingProject.set(true);
    this._syncError.set(null);
    try {
      const project = await this.drive.createProject(name);
      this._projects.update((prev) => [project, ...prev]);
      await this.selectProject(project);
      this.toast.success('Projet créé', `Le dossier « ${project.name} » est prêt sur Google Drive.`);
      return project;
    } catch (err) {
      const msg = this.extractError(err, 'Échec de création du projet.');
      this._syncError.set(msg);
      this.toast.error('Création impossible', msg);
      throw err;
    } finally {
      this._isLoadingProject.set(false);
    }
  }

  async selectProject(project: DriveProject): Promise<void> {
    this._isLoadingProject.set(true);
    this._syncError.set(null);
    this._conflict.set(null);
    try {
      const loaded = await this.drive.openProject(project);
      const categorized = this.engine.categorizeAll(loaded.transactions, loaded.rules);
      categorized.sort(compareTransactionsByDateDesc);

      this._projectFiles.set(loaded.files);
      this._rules.set(loaded.rules);
      this._transactions.set(categorized);
      this.saveLastProjectId(project.id);
    } catch (err) {
      const msg = this.extractError(err, `Impossible d’ouvrir le projet « ${project.name} ».`);
      this._syncError.set(msg);
      this.toast.error('Chargement échoué', msg);
      throw err;
    } finally {
      this._isLoadingProject.set(false);
    }
  }

  async tryAutoReopenLastProject(): Promise<boolean> {
    const lastId = this.getLastProjectId();
    if (!lastId) return false;

    try {
      const projects = this._projects().length > 0 ? this._projects() : await this.loadProjects();
      const match = projects.find((p) => p.id === lastId);
      if (!match) return false;
      await this.selectProject(match);
      return true;
    } catch {
      return false;
    }
  }

  async reloadCurrentProject(): Promise<void> {
    const current = this.activeProject();
    if (!current) return;
    await this.selectProject(current);
    this.toast.info('Données synchronisées', 'Les fichiers ont été rechargés depuis Google Drive.');
  }

  closeProject(): void {
    this._projectFiles.set(null);
    this._rules.set(createDefaultRulesConfig());
    this._transactions.set([]);
    this._conflict.set(null);
    this.clearLastProjectId();
  }

  resetAll(): void {
    this.closeProject();
    this._projects.set([]);
    this._syncError.set(null);
    this.drive.clearCache();
  }

  /**
   * Sauvegarde les règles, recatégorise toutes les transactions en mémoire
   * et synchronise `regles.json` + `transactions.json` sur Google Drive.
   */
  async updateRulesAndRecategorize(
    newRules: RulesConfig,
    successMessage = 'Règles enregistrées sur Google Drive.',
    forceOverwrite = false,
    clearManualOverrideIds?: string[],
  ): Promise<boolean> {
    const files = this._projectFiles();
    if (!files) return false;

    this._isSaving.set(true);
    try {
      const clearSet =
        clearManualOverrideIds && clearManualOverrideIds.length > 0
          ? new Set(clearManualOverrideIds)
          : null;
      const sourceTransactions = clearSet
        ? this._transactions().map((tx) =>
            clearSet.has(tx.id) ? { ...tx, manualOverride: false, categoryId: undefined } : tx,
          )
        : this._transactions();

      const recategorized = this.engine.categorizeAll(sourceTransactions, newRules);
      recategorized.sort(compareTransactionsByDateDesc);

      const newRulesModTime = await this.drive.saveJsonFile(
        files.rulesFileId,
        newRules,
        files.rulesModifiedTime,
        'rules',
        forceOverwrite,
      );

      const txPayload: TransactionsFile = {
        version: 1,
        updatedAt: new Date().toISOString(),
        transactions: recategorized,
      };

      const newTxModTime = await this.drive.saveJsonFile(
        files.transactionsFileId,
        txPayload,
        files.transactionsModifiedTime,
        'transactions',
        forceOverwrite,
      );

      this._rules.set(newRules);
      this._transactions.set(recategorized);
      this._projectFiles.set({
        ...files,
        rulesModifiedTime: newRulesModTime,
        transactionsModifiedTime: newTxModTime,
      });

      this.toast.success('Synchronisé', successMessage);
      return true;
    } catch (err) {
      if (err instanceof DriveConflictError) {
        this._conflict.set({
          fileType: err.fileType,
          localModifiedTime: err.localModifiedTime,
          remoteModifiedTime: err.remoteModifiedTime,
          forceAction: async () => {
            await this.updateRulesAndRecategorize(
              newRules,
              successMessage,
              true,
              clearManualOverrideIds,
            );
          },
        });
        return false;
      }
      this.toast.error('Erreur de sauvegarde', this.extractError(err, 'Échec de sauvegarde Drive.'));
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  /**
   * Ajoute rapidement une règle IBAN ou mot-clé (depuis l'écran Catégories ou Règles).
   */
  async addRuleAndRecategorize(params: BatchRuleEntry): Promise<boolean> {
    return this.addRulesBatchAndRecategorize([params]);
  }

  /**
   * Ajoute ou met à jour un lot de règles (IBAN et/ou mots-clés) en une seule opération atomique
   * et recatégorise toutes les transactions sur Google Drive.
   */
  async addRulesBatchAndRecategorize(
    entries: BatchRuleEntry[],
    options?: { clearManualOverrideIds?: string[] },
  ): Promise<boolean> {
    const validEntries = entries.filter((e) => e.pattern.trim() && e.categoryId);
    if (validEntries.length === 0) return false;

    const current = this._rules();
    const updated: RulesConfig = {
      ...current,
      categories: [...current.categories],
      ibanRules: { ...current.ibanRules },
      keywordRules: [...current.keywordRules],
      ignoredTransferRules: [...(current.ignoredTransferRules ?? [])],
    };

    const newKeywordRules: KeywordRule[] = [];
    let appliedCount = 0;

    for (const entry of validEntries) {
      const pattern = entry.pattern.trim();
      const merchant = entry.merchant.trim();

      if (entry.ruleType === 'iban') {
        const ibanKey = normalizeIban(pattern);
        if (!ibanKey) continue;
        updated.ibanRules[ibanKey] = {
          merchant: merchant || ibanKey,
          categoryId: entry.categoryId,
        };
        appliedCount++;
      } else {
        const isRegex = Boolean(entry.isRegex);
        const normKey = isRegex ? pattern : normalizeSearchText(pattern);
        const existingIdx = updated.keywordRules.findIndex((r) =>
          isRegex
            ? r.isRegex && r.pattern.trim() === pattern
            : !r.isRegex && normalizeSearchText(r.pattern) === normKey,
        );

        if (existingIdx !== -1) {
          updated.keywordRules[existingIdx] = {
            ...updated.keywordRules[existingIdx],
            pattern,
            isRegex,
            merchant: merchant || pattern,
            categoryId: entry.categoryId,
          };
        } else {
          const dupNewIdx = newKeywordRules.findIndex((r) =>
            isRegex
              ? r.isRegex && r.pattern.trim() === pattern
              : !r.isRegex && normalizeSearchText(r.pattern) === normKey,
          );
          if (dupNewIdx !== -1) {
            newKeywordRules[dupNewIdx] = {
              ...newKeywordRules[dupNewIdx],
              merchant: merchant || pattern,
              categoryId: entry.categoryId,
            };
          } else {
            newKeywordRules.push({
              id: this.generateId('kw'),
              pattern,
              isRegex,
              merchant: merchant || pattern,
              categoryId: entry.categoryId,
            });
          }
        }
        appliedCount++;
      }
    }

    if (appliedCount === 0) return false;

    if (newKeywordRules.length > 0) {
      updated.keywordRules = [...newKeywordRules, ...updated.keywordRules];
    }

    const message =
      appliedCount === 1
        ? `Règle « ${validEntries[0].merchant.trim() || validEntries[0].pattern.trim()} » enregistrée et transactions recatégorisées.`
        : `${appliedCount} règles enregistrées et transactions recatégorisées.`;

    return this.updateRulesAndRecategorize(
      updated,
      message,
      false,
      options?.clearManualOverrideIds,
    );
  }

  /**
   * Ajoute une règle de transfert/opération ignoré(e) (IBAN source/destination ou mot-clé)
   * et réévalue toutes les transactions.
   */
  async addIgnoredTransferRule(rule: Omit<IgnoredTransferRule, 'id'>): Promise<boolean> {
    return this.addIgnoredTransferRulesBatch([rule]);
  }

  /**
   * Ajoute un lot de règles d'exclusion (transferts IBAN ou mots-clés) en une seule opération
   * atomique et réévalue toutes les transactions sur Google Drive.
   */
  async addIgnoredTransferRulesBatch(
    rulesToAdd: Omit<IgnoredTransferRule, 'id'>[],
  ): Promise<boolean> {
    const validRules: IgnoredTransferRule[] = [];
    for (const rule of rulesToAdd) {
      const source = rule.source?.trim() || undefined;
      const destination = rule.destination?.trim() || undefined;
      const keyword = rule.keyword?.trim() || undefined;
      if (!source && !destination && !keyword) continue;

      validRules.push({
        id: this.generateId('ign'),
        label: rule.label?.trim() || undefined,
        source,
        destination,
        bidirectional: keyword ? undefined : (rule.bidirectional ?? true),
        keyword,
        isRegex: keyword ? Boolean(rule.isRegex) : undefined,
        enabled: rule.enabled ?? true,
      });
    }

    if (validRules.length === 0) return false;

    const current = this._rules();
    const updated: RulesConfig = {
      ...current,
      ignoredTransferRules: [...validRules, ...(current.ignoredTransferRules ?? [])],
    };

    const msg =
      validRules.length === 1
        ? `Règle d’exclusion « ${validRules[0].label || validRules[0].keyword || validRules[0].source || validRules[0].destination} » enregistrée.`
        : `${validRules.length} règles ajoutées à la liste d’exclusion.`;

    return this.updateRulesAndRecategorize(updated, msg);
  }

  /**
   * Ajoute un ou plusieurs IBAN dans un groupe existant ou crée un nouveau groupe d'IBAN.
   * Un IBAN appartient toujours à au plus un seul groupe (s'il était dans un autre groupe, il en est retiré).
   */
  async assignIbansToGroup(params: {
    ibans: string[];
    groupId?: string;
    newGroupName?: string;
  }): Promise<IbanGroup | null> {
    const normalizedIbans = Array.from(
      new Set(params.ibans.map((i) => normalizeIban(i)).filter(Boolean)),
    );
    if (normalizedIbans.length === 0) return null;

    const current = this._rules();
    const existingGroups = (current.ibanGroups ?? []).map((g) => ({
      ...g,
      ibans: Array.from(new Set(g.ibans.map((i) => normalizeIban(i)).filter(Boolean))),
    }));
    const movingSet = new Set(normalizedIbans);

    let targetGroup: IbanGroup | null = null;
    let nextGroups: IbanGroup[];

    if (params.groupId) {
      const targetExists = existingGroups.some((g) => g.id === params.groupId);
      if (!targetExists) return null;

      nextGroups = existingGroups
        .map((g) => {
          if (g.id === params.groupId) {
            const merged = Array.from(new Set([...g.ibans, ...normalizedIbans]));
            targetGroup = { ...g, ibans: merged };
            return targetGroup;
          }
          return { ...g, ibans: g.ibans.filter((i) => !movingSet.has(i)) };
        })
        .filter((g) => g.ibans.length > 0);
    } else {
      const cleanName = params.newGroupName?.trim();
      if (!cleanName) return null;

      const created: IbanGroup = {
        id: this.generateId('grp'),
        name: cleanName,
        ibans: normalizedIbans,
      };
      targetGroup = created;

      const cleanedOthers = existingGroups
        .map((g) => ({ ...g, ibans: g.ibans.filter((i) => !movingSet.has(i)) }))
        .filter((g) => g.ibans.length > 0);
      nextGroups = [created, ...cleanedOthers];
    }

    if (!targetGroup) return null;

    const updated: RulesConfig = {
      ...current,
      ibanGroups: nextGroups,
    };

    const msg = params.groupId
      ? `${normalizedIbans.length} IBAN ajouté(s) au groupe « ${targetGroup.name} ».`
      : `Groupe « ${targetGroup.name} » créé avec ${normalizedIbans.length} IBAN.`;

    const ok = await this.updateRulesAndRecategorize(updated, msg);
    return ok ? targetGroup : null;
  }

  /**
   * Renomme un groupe d'IBAN existant et recatégorise les transactions.
   */
  async renameIbanGroup(groupId: string, newName: string): Promise<boolean> {
    const cleanName = newName.trim();
    if (!cleanName) return false;

    const current = this._rules();
    const groups = current.ibanGroups ?? [];
    if (!groups.some((g) => g.id === groupId)) return false;

    const nextGroups = groups.map((g) => (g.id === groupId ? { ...g, name: cleanName } : g));
    return this.updateRulesAndRecategorize(
      { ...current, ibanGroups: nextGroups },
      `Groupe d’IBAN renommé en « ${cleanName} ».`,
    );
  }

  /**
   * Retire un IBAN d'un groupe (supprime le groupe s'il ne contient plus aucun IBAN).
   */
  async removeIbanFromGroup(groupId: string, iban: string): Promise<boolean> {
    const norm = normalizeIban(iban);
    if (!norm) return false;

    const current = this._rules();
    const groups = current.ibanGroups ?? [];
    const target = groups.find((g) => g.id === groupId);
    if (!target) return false;

    const nextGroups = groups
      .map((g) =>
        g.id === groupId ? { ...g, ibans: g.ibans.filter((i) => normalizeIban(i) !== norm) } : g,
      )
      .filter((g) => g.ibans.length > 0);

    return this.updateRulesAndRecategorize(
      { ...current, ibanGroups: nextGroups },
      `IBAN retiré du groupe « ${target.name} ».`,
    );
  }

  /**
   * Supprime un groupe d'IBAN entier (sans supprimer les règles IBAN individuelles).
   */
  async deleteIbanGroup(groupId: string): Promise<boolean> {
    const current = this._rules();
    const groups = current.ibanGroups ?? [];
    const target = groups.find((g) => g.id === groupId);
    if (!target) return false;

    const nextGroups = groups.filter((g) => g.id !== groupId);
    return this.updateRulesAndRecategorize(
      { ...current, ibanGroups: nextGroups },
      `Groupe d’IBAN « ${target.name} » supprimé.`,
    );
  }

  /**
   * Force ou retire la catégorie manuelle sur une transaction isolée.
   */
  async setManualCategoryOverride(
    transactionId: string,
    categoryId: string | null,
    merchantName?: string,
    forceOverwrite = false,
  ): Promise<boolean> {
    const files = this._projectFiles();
    if (!files) return false;

    const currentRules = this._rules();
    const updatedList = this._transactions().map((tx) => {
      if (tx.id !== transactionId) return tx;

      if (!categoryId || categoryId === UNCATEGORIZED_ID) {
        // Retire l'override manuel et ré-applique les règles
        return this.engine.categorizeTransaction(
          { ...tx, manualOverride: false, categoryId: undefined },
          currentRules,
        );
      }

      return {
        ...tx,
        categoryId,
        merchantName: merchantName !== undefined ? merchantName.trim() || undefined : tx.merchantName,
        manualOverride: true,
      };
    }).sort(compareTransactionsByDateDesc);

    this._isSaving.set(true);
    try {
      const txPayload: TransactionsFile = {
        version: 1,
        updatedAt: new Date().toISOString(),
        transactions: updatedList,
      };

      const newTxModTime = await this.drive.saveJsonFile(
        files.transactionsFileId,
        txPayload,
        files.transactionsModifiedTime,
        'transactions',
        forceOverwrite,
      );

      this._transactions.set(updatedList);
      this._projectFiles.set({ ...files, transactionsModifiedTime: newTxModTime });
      this.toast.success('Transaction mise à jour', 'Modification enregistrée sur Google Drive.');
      return true;
    } catch (err) {
      if (err instanceof DriveConflictError) {
        this._conflict.set({
          fileType: err.fileType,
          localModifiedTime: err.localModifiedTime,
          remoteModifiedTime: err.remoteModifiedTime,
          forceAction: async () => {
            await this.setManualCategoryOverride(transactionId, categoryId, merchantName, true);
          },
        });
        return false;
      }
      this.toast.error('Erreur de sauvegarde', this.extractError(err, 'Échec de sauvegarde Drive.'));
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  /**
   * Force ou retire la catégorie manuelle sur un lot de transactions en une seule sauvegarde Drive.
   */
  async setManualCategoryOverrideBatch(
    transactionIds: string[],
    categoryId: string | null,
    forceOverwrite = false,
  ): Promise<boolean> {
    const files = this._projectFiles();
    if (!files || transactionIds.length === 0) return false;

    const idSet = new Set(transactionIds);
    const currentRules = this._rules();
    let changedCount = 0;

    const updatedList = this._transactions()
      .map((tx) => {
        if (!idSet.has(tx.id)) return tx;
        changedCount++;

        if (!categoryId || categoryId === UNCATEGORIZED_ID) {
          return this.engine.categorizeTransaction(
            { ...tx, manualOverride: false, categoryId: undefined },
            currentRules,
          );
        }

        return {
          ...tx,
          categoryId,
          manualOverride: true,
        };
      })
      .sort(compareTransactionsByDateDesc);

    if (changedCount === 0) return false;

    this._isSaving.set(true);
    try {
      const txPayload: TransactionsFile = {
        version: 1,
        updatedAt: new Date().toISOString(),
        transactions: updatedList,
      };

      const newTxModTime = await this.drive.saveJsonFile(
        files.transactionsFileId,
        txPayload,
        files.transactionsModifiedTime,
        'transactions',
        forceOverwrite,
      );

      this._transactions.set(updatedList);
      this._projectFiles.set({ ...files, transactionsModifiedTime: newTxModTime });
      this.toast.success(
        'Transactions mises à jour',
        `${changedCount} transaction(s) catégorisée(s) manuellement sur Google Drive.`,
      );
      return true;
    } catch (err) {
      if (err instanceof DriveConflictError) {
        this._conflict.set({
          fileType: err.fileType,
          localModifiedTime: err.localModifiedTime,
          remoteModifiedTime: err.remoteModifiedTime,
          forceAction: async () => {
            await this.setManualCategoryOverrideBatch(transactionIds, categoryId, true);
          },
        });
        return false;
      }
      this.toast.error('Erreur de sauvegarde', this.extractError(err, 'Échec de sauvegarde Drive.'));
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  /**
   * Met à jour les tags des fichiers CSV importés dans `regles.json` (sans réécrire `transactions.json`).
   */
  async updateFileTags(
    fileTags: FileTag[],
    importedFileTags: Record<string, string>,
    accountFileTags?: Record<string, string>,
    successMessage?: string,
    forceOverwrite = false,
  ): Promise<boolean> {
    const files = this._projectFiles();
    if (!files) return false;

    const currentRules = this._rules();
    const updatedRules: RulesConfig = {
      ...currentRules,
      fileTags,
      importedFileTags,
      accountFileTags: accountFileTags ?? { ...(currentRules.accountFileTags ?? {}) },
    };

    this._isSaving.set(true);
    try {
      const newRulesModTime = await this.drive.saveJsonFile(
        files.rulesFileId,
        updatedRules,
        files.rulesModifiedTime,
        'rules',
        forceOverwrite,
      );

      this._rules.set(updatedRules);
      this._projectFiles.set({ ...files, rulesModifiedTime: newRulesModTime });
      if (successMessage) {
        this.toast.success('Tags enregistrés', successMessage);
      }
      return true;
    } catch (err) {
      if (err instanceof DriveConflictError) {
        this._conflict.set({
          fileType: err.fileType,
          localModifiedTime: err.localModifiedTime,
          remoteModifiedTime: err.remoteModifiedTime,
          forceAction: async () => {
            await this.updateFileTags(
              fileTags,
              importedFileTags,
              accountFileTags,
              successMessage,
              true,
            );
          },
        });
        return false;
      }
      this.toast.error('Erreur de sauvegarde', this.extractError(err, 'Échec de sauvegarde Drive.'));
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  /**
   * Importe de nouvelles transactions dédupliquées, archive les CSV bruts dans `exports_bruts/`
   * (sauf si `archiveFileId` est déjà fourni lors d'un ré-import) et sauvegarde `transactions.json`.
   */
  async commitImportedTransactions(
    newTransactions: Transaction[],
    rawFiles: {
      fileName: string;
      rawText: string;
      tagId?: string;
      archiveFileId?: string;
      accountIbans?: string[];
      transactionIds?: string[];
    }[],
    duplicateCount: number,
    forceOverwrite = false,
    allParsedTransactions?: Transaction[],
  ): Promise<{ imported: number; duplicates: number; enriched: number } | null> {
    const files = this._projectFiles();
    if (!files) return null;

    this._isSaving.set(true);
    try {
      const rules = this._rules();

      // Archive les CSV bruts dans exports_bruts/ (sauf ré-import d'une archive existante)
      // et récupère l'ID Drive de chaque fichier pour le lier aux transactions.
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
            const seqKey = this.buildLegacySeqKey(parsedTx);
            if (seqKey) accountByLegacySeq.set(seqKey, parsedTx.accountIban);
            accountByContent.set(this.buildContentMatchKey(parsedTx), parsedTx.accountIban);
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
        // Ne jamais écraser un fichier tagué par un fichier non tagué
        const existingHasTag = Boolean(updatedImportedFileTags[existingId]);
        if (hasTag && !existingHasTag) {
          map.set(key, fileId);
        }
      };

      for (const f of rawFiles) {
        let driveFileId = f.archiveFileId;
        if (!driveFileId) {
          const uploaded = await this.drive.uploadRawCsv(
            files.rawExportsFolderId,
            f.fileName,
            f.rawText,
          );
          driveFileId = uploaded.id;
        }
        if (driveFileId && f.tagId) {
          updatedImportedFileTags[driveFileId] = f.tagId;
          if (f.accountIbans) {
            for (const iban of f.accountIbans) {
              const norm = normalizeIban(iban);
              if (norm) updatedAccountFileTags[norm] = f.tagId;
            }
          }
          hasNewFileTags = true;
        }
        if (driveFileId && f.transactionIds) {
          const fileHasTag = Boolean(f.tagId || updatedImportedFileTags[driveFileId]);
          for (const txId of f.transactionIds) {
            setPreferredSourceFile(sourceFileByTxId, txId, driveFileId, fileHasTag);
            const parsedTx = parsedTxById.get(txId);
            if (parsedTx) {
              const seqKey = this.buildLegacySeqKey(parsedTx);
              if (seqKey) {
                setPreferredSourceFile(sourceFileByLegacySeq, seqKey, driveFileId, fileHasTag);
              }
              setPreferredSourceFile(
                sourceFileByContent,
                this.buildContentMatchKey(parsedTx),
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
      const existingUpdated = this._transactions().map((tx) => {
        const seqKey = this.buildLegacySeqKey(tx);
        const contentKey = this.buildContentMatchKey(tx);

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

      const merged = [...uniqueToAdd, ...existingUpdated].sort(compareTransactionsByDateDesc);

      let newTxModTime = files.transactionsModifiedTime;
      if (uniqueToAdd.length > 0 || enrichedCount > 0) {
        const txPayload: TransactionsFile = {
          version: 1,
          updatedAt: new Date().toISOString(),
          transactions: merged,
        };

        newTxModTime = await this.drive.saveJsonFile(
          files.transactionsFileId,
          txPayload,
          files.transactionsModifiedTime,
          'transactions',
          forceOverwrite,
        );
      }

      let latestRulesModTime = files.rulesModifiedTime;
      if (hasNewFileTags) {
        const updatedRules: RulesConfig = {
          ...rules,
          importedFileTags: updatedImportedFileTags,
          accountFileTags: updatedAccountFileTags,
        };
        latestRulesModTime = await this.drive.saveJsonFile(
          files.rulesFileId,
          updatedRules,
          files.rulesModifiedTime,
          'rules',
          forceOverwrite,
        );
        this._rules.set(updatedRules);
      }

      this._transactions.set(merged);
      this._projectFiles.set({
        ...files,
        transactionsModifiedTime: newTxModTime,
        rulesModifiedTime: latestRulesModTime,
      });

      const summaryParts = [
        `${uniqueToAdd.length} nouvelle(s) transaction(s) importée(s)`,
        `${duplicateCount} doublon(s) ignoré(s)`,
      ];
      if (enrichedCount > 0) {
        summaryParts.push(`${enrichedCount} transaction(s) enrichie(s)`);
      }
      this.toast.success('Import terminé', `${summaryParts.join(', ')}.`);

      return { imported: uniqueToAdd.length, duplicates: duplicateCount, enriched: enrichedCount };
    } catch (err) {
      if (err instanceof DriveConflictError) {
        this._conflict.set({
          fileType: err.fileType,
          localModifiedTime: err.localModifiedTime,
          remoteModifiedTime: err.remoteModifiedTime,
          forceAction: async () => {
            await this.commitImportedTransactions(
              newTransactions,
              rawFiles,
              duplicateCount,
              true,
              allParsedTransactions,
            );
          },
        });
        return null;
      }
      this.toast.error(
        'Échec de l’import',
        this.extractError(err, 'Impossible de sauvegarder les transactions sur Drive.'),
      );
      return null;
    } finally {
      this._isSaving.set(false);
    }
  }

  /**
   * Reconstruit et répare proprement `transactions.json` à partir des archives CSV de `exports_bruts/` :
   * - Supprime les doublons corrompus (ex. anciens imports ayant attribué le mauvais `accountIban`),
   * - Importe les transactions manquantes (ex. comptes dont les séquences entraient en collision),
   * - Préserve tous les overrides manuels (`manualOverride`) et les transactions hors archives,
   * - Reconstruit `accountFileTags` à partir des archives taguées et recatégorise le tout.
   */
  async rebuildTransactionsFromArchives(
    archives: {
      archiveFileId: string;
      fileName: string;
      tagId?: string;
      transactions: Transaction[];
    }[],
    forceOverwrite = false,
  ): Promise<{ total: number; added: number; removedDuplicates: number } | null> {
    const files = this._projectFiles();
    if (!files) return null;

    this._isSaving.set(true);
    try {
      const rules = this._rules();
      const importedFileTags: Record<string, string> = { ...(rules.importedFileTags ?? {}) };
      const rebuiltAccountFileTags: Record<string, string> = {};

      // 1. Fusionne les transactions canoniques de toutes les archives (ID = compte + séquence/hash)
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

          const seqKey = this.buildLegacySeqKey(tx);
          if (seqKey) canonicalSeqKeys.add(seqKey);
          canonicalContentKeys.add(this.buildContentMatchKey(tx));
        }
      }

      // 2. Sauvegarde tous les overrides manuels de l'existant pour ne rien perdre
      const overrideById = new Map<string, { categoryId: string; merchantName?: string }>();
      const overrideBySeq = new Map<string, { categoryId: string; merchantName?: string }>();
      const overrideByContent = new Map<string, { categoryId: string; merchantName?: string }>();
      const existingList = this._transactions();

      for (const tx of existingList) {
        if (tx.manualOverride && tx.categoryId) {
          const payload = { categoryId: tx.categoryId, merchantName: tx.merchantName };
          overrideById.set(tx.id, payload);
          const seqKey = this.buildLegacySeqKey(tx);
          if (seqKey) overrideBySeq.set(seqKey, payload);
          overrideByContent.set(this.buildContentMatchKey(tx), payload);
        }
      }

      // 3. Applique les overrides manuels sur les transactions canoniques
      const canonicalList: Transaction[] = Array.from(canonicalById.values()).map((tx) => {
        const seqKey = this.buildLegacySeqKey(tx);
        const override =
          overrideById.get(tx.id) ??
          (seqKey ? overrideBySeq.get(seqKey) : undefined) ??
          overrideByContent.get(this.buildContentMatchKey(tx));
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

      // 4. Conserve les éventuelles transactions existantes qui ne proviennent d'aucune archive
      // (tout en éliminant les doublons / entrées corrompues qui correspondent à une archive)
      const preservedOrphans: Transaction[] = [];
      let matchedExistingCount = 0;
      for (const tx of existingList) {
        const seqKey = this.buildLegacySeqKey(tx);
        const contentKey = this.buildContentMatchKey(tx);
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

      const finalList = this.engine
        .categorizeAll([...canonicalList, ...preservedOrphans], updatedRules)
        .sort(compareTransactionsByDateDesc);

      const txPayload: TransactionsFile = {
        version: 1,
        updatedAt: new Date().toISOString(),
        transactions: finalList,
      };

      const newTxModTime = await this.drive.saveJsonFile(
        files.transactionsFileId,
        txPayload,
        files.transactionsModifiedTime,
        'transactions',
        forceOverwrite,
      );

      const newRulesModTime = await this.drive.saveJsonFile(
        files.rulesFileId,
        updatedRules,
        files.rulesModifiedTime,
        'rules',
        forceOverwrite,
      );

      this._rules.set(updatedRules);
      this._transactions.set(finalList);
      this._projectFiles.set({
        ...files,
        transactionsModifiedTime: newTxModTime,
        rulesModifiedTime: newRulesModTime,
      });

      const removedDuplicates = Math.max(0, matchedExistingCount - canonicalList.length);
      const added = Math.max(0, canonicalList.length - matchedExistingCount + removedDuplicates);
      this.toast.success(
        'Archives réparées & synchronisées',
        `${finalList.length} transaction(s) propres au total (${removedDuplicates} doublon(s) corrompu(s) nettoyé(s)).`,
      );

      return { total: finalList.length, added, removedDuplicates };
    } catch (err) {
      if (err instanceof DriveConflictError) {
        this._conflict.set({
          fileType: err.fileType,
          localModifiedTime: err.localModifiedTime,
          remoteModifiedTime: err.remoteModifiedTime,
          forceAction: async () => {
            await this.rebuildTransactionsFromArchives(archives, true);
          },
        });
        return null;
      }
      this.toast.error(
        'Échec de la réparation',
        this.extractError(err, 'Impossible de reconstruire les transactions depuis les archives.'),
      );
      return null;
    } finally {
      this._isSaving.set(false);
    }
  }

  async resolveConflictReload(): Promise<void> {
    this._conflict.set(null);
    await this.reloadCurrentProject();
  }

  async resolveConflictForceOverwrite(): Promise<void> {
    const active = this._conflict();
    if (!active) return;
    this._conflict.set(null);
    await active.forceAction();
  }

  dismissConflict(): void {
    this._conflict.set(null);
  }

  generateId(prefix = 'id'): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
    }
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  private buildLegacySeqKey(tx: Transaction): string | null {
    if (!tx.sequenceNumber) return null;
    return `${tx.sequenceNumber.replace(/\s+/g, '').toUpperCase()}|${tx.date}|${tx.amount.toFixed(2)}`;
  }

  private buildContentMatchKey(tx: Transaction): string {
    return [
      tx.date,
      tx.amount.toFixed(2),
      normalizeIban(tx.counterpartyIban),
      tx.counterpartyName.replace(/\s+/g, ' ').trim().toUpperCase(),
      tx.details.replace(/\s+/g, ' ').trim().toUpperCase(),
    ].join('|');
  }

  private saveLastProjectId(id: string): void {
    try {
      localStorage.setItem(LAST_PROJECT_STORAGE_KEY, id);
    } catch {
      // ignore
    }
  }

  private getLastProjectId(): string | null {
    try {
      return localStorage.getItem(LAST_PROJECT_STORAGE_KEY);
    } catch {
      return null;
    }
  }

  private clearLastProjectId(): void {
    try {
      localStorage.removeItem(LAST_PROJECT_STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  private extractError(err: unknown, fallback: string): string {
    if (err instanceof HttpErrorResponse) {
      const gErr = (err.error as {
        error?: { message?: string; status?: string; errors?: { reason?: string; message?: string }[] };
      } | null)?.error;
      const reason = gErr?.errors?.[0]?.reason ?? gErr?.status ?? '';
      const rawMessage = gErr?.message ?? '';

      if (reason === 'accessNotConfigured' || rawMessage.includes('has not been used in project')) {
        return 'Google Drive API n’est pas activée sur votre projet Google Cloud Console (API et services → Bibliothèque → Google Drive API → Activer).';
      }
      if (
        reason === 'insufficientPermissions' ||
        reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' ||
        rawMessage.includes('insufficient authentication scopes')
      ) {
        return 'Permission Google Drive manquante : déconnectez-vous puis reconnectez-vous en cochant bien la case d’accès Google Drive sur l’écran de consentement.';
      }
      if (rawMessage) {
        return `Google Drive (${err.status}) : ${rawMessage}`;
      }
    }
    if (err instanceof Error && err.message) {
      return err.message;
    }
    return fallback;
  }
}
