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

  readonly interAccountTransactions = computed(() =>
    this._transactions().filter((tx) => Boolean(tx.ignoredTransfer)),
  );

  readonly interAccountCount = computed(() => this.interAccountTransactions().length);

  /** Number of existing transactions missing `accountIban` or `sourceFileId` */
  readonly legacyMetadataMissingCount = computed(
    () => this._transactions().filter((tx) => !tx.accountIban || !tx.sourceFileId).length,
  );

  /**
   * Detects corrupted duplicates (e.g., same transaction appearing twice with different
   * `accountIban` or IDs from a legacy import without account IBAN).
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
          // Exact same transaction present both without IBAN and with IBAN -> legacy duplicate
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

  /** List of accounts (own IBANs + counterparty IBANs) detected in transactions */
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

  getCategoryFullLabel(categoryId?: string, fallback = 'Uncategorized'): string {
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
   * Returns the file tag (name + color) associated with a transaction:
   * 1. via `tx.sourceFileId` -> `importedFileTags`
   * 2. fallback via `tx.accountIban` -> `accountFileTags` (for previously imported transactions)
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
      const msg = this.extractError(err, 'Unable to list your Google Drive projects.');
      this._syncError.set(msg);
      this.toast.error('Google Drive Error', msg);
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
      this.toast.success('Project Created', `Folder "${project.name}" is ready on Google Drive.`);
      return project;
    } catch (err) {
      const msg = this.extractError(err, 'Failed to create project.');
      this._syncError.set(msg);
      this.toast.error('Creation Failed', msg);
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
      const msg = this.extractError(err, `Unable to open project "${project.name}".`);
      this._syncError.set(msg);
      this.toast.error('Load Failed', msg);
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
    this.toast.info('Data Synced', 'Files have been reloaded from Google Drive.');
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
   * Saves rules, recategorizes all transactions in memory,
   * and syncs `regles.json` + `transactions.json` to Google Drive.
   */
  async updateRulesAndRecategorize(
    newRules: RulesConfig,
    successMessage = 'Rules saved to Google Drive.',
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

      this.toast.success('Synced', successMessage);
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
      this.toast.error('Save Error', this.extractError(err, 'Failed to save to Drive.'));
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  /**
   * Quickly adds an IBAN or keyword rule (from Transactions or Rules screen).
   */
  async addRuleAndRecategorize(params: BatchRuleEntry): Promise<boolean> {
    return this.addRulesBatchAndRecategorize([params]);
  }

  /**
   * Adds or updates a batch of rules (IBAN and/or keyword) in a single atomic operation
   * and recategorizes all transactions on Google Drive.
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
        ? `Rule "${validEntries[0].merchant.trim() || validEntries[0].pattern.trim()}" saved and transactions recategorized.`
        : `${appliedCount} rules saved and transactions recategorized.`;

    return this.updateRulesAndRecategorize(
      updated,
      message,
      false,
      options?.clearManualOverrideIds,
    );
  }

  /**
   * Adds an inter-account transaction rule (source/destination IBAN or keyword)
   * and re-evaluates all transactions.
   */
  async addInterAccountRule(rule: Omit<IgnoredTransferRule, 'id'>): Promise<boolean> {
    return this.addInterAccountRulesBatch([rule]);
  }

  /**
   * Adds a batch of inter-account rules (IBAN transfers or keywords) in a single atomic
   * operation and re-evaluates all transactions on Google Drive.
   */
  async addInterAccountRulesBatch(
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
        ? `Inter-account rule "${validRules[0].label || validRules[0].keyword || validRules[0].source || validRules[0].destination}" saved.`
        : `${validRules.length} inter-account rules added.`;

    return this.updateRulesAndRecategorize(updated, msg);
  }

  /**
   * Adds one or more IBANs to an existing group or creates a new IBAN group.
   * An IBAN always belongs to at most one group (if it was in another group, it is moved).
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
      ? `${normalizedIbans.length} IBAN(s) added to group "${targetGroup.name}".`
      : `Group "${targetGroup.name}" created with ${normalizedIbans.length} IBAN(s).`;

    const ok = await this.updateRulesAndRecategorize(updated, msg);
    return ok ? targetGroup : null;
  }

  /**
   * Renames an existing IBAN group and recategorizes transactions.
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
      `IBAN group renamed to "${cleanName}".`,
    );
  }

  /**
   * Removes an IBAN from a group (deletes the group if it has no IBANs left).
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
      `IBAN removed from group "${target.name}".`,
    );
  }

  /**
   * Deletes an entire IBAN group (without deleting individual IBAN rules).
   */
  async deleteIbanGroup(groupId: string): Promise<boolean> {
    const current = this._rules();
    const groups = current.ibanGroups ?? [];
    const target = groups.find((g) => g.id === groupId);
    if (!target) return false;

    const nextGroups = groups.filter((g) => g.id !== groupId);
    return this.updateRulesAndRecategorize(
      { ...current, ibanGroups: nextGroups },
      `IBAN group "${target.name}" deleted.`,
    );
  }

  /**
   * Forces or clears the manual category on a single transaction.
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
        // Remove manual override and re-apply rules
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
      this.toast.success('Transaction Updated', 'Changes saved to Google Drive.');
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
      this.toast.error('Save Error', this.extractError(err, 'Failed to save to Drive.'));
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  /**
   * Forces or clears the manual category on a batch of transactions in a single Drive save.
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
        'Transactions Updated',
        `${changedCount} transaction(s) manually categorized on Google Drive.`,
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
      this.toast.error('Save Error', this.extractError(err, 'Failed to save to Drive.'));
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  /**
   * Updates tags of imported CSV files in `regles.json` (without rewriting `transactions.json`).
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
        this.toast.success('Tags Saved', successMessage);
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
      this.toast.error('Save Error', this.extractError(err, 'Failed to save to Drive.'));
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  /**
   * Imports new deduplicated transactions, archives raw CSVs in `exports_bruts/`
   * (unless `archiveFileId` is already provided during a re-import), and saves `transactions.json`.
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

      // Archive raw CSVs in exports_bruts/ (unless re-importing an existing archive)
      // and capture each file's Drive ID to link it to transactions.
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
        // Never overwrite a tagged file with an untagged file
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
        `${uniqueToAdd.length} new transaction(s) imported`,
        `${duplicateCount} duplicate(s) skipped`,
      ];
      if (enrichedCount > 0) {
        summaryParts.push(`${enrichedCount} transaction(s) enriched`);
      }
      this.toast.success('Import Complete', `${summaryParts.join(', ')}.`);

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
        'Import Failed',
        this.extractError(err, 'Unable to save transactions to Drive.'),
      );
      return null;
    } finally {
      this._isSaving.set(false);
    }
  }

  /**
   * Cleanly rebuilds and repairs `transactions.json` from CSV archives in `exports_bruts/`:
   * - Removes corrupted duplicates (e.g., legacy imports that assigned the wrong `accountIban`),
   * - Imports missing transactions (e.g., accounts whose sequence numbers collided),
   * - Preserves all manual overrides (`manualOverride`) and non-archived transactions,
   * - Rebuilds `accountFileTags` from tagged archives and recategorizes everything.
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

      // 1. Merge canonical transactions from all archives (ID = account + sequence/hash)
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

      // 2. Preserve all existing manual overrides so nothing is lost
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

      // 3. Apply manual overrides onto canonical transactions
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

      // 4. Keep any existing transactions that did not come from any archive
      // (while eliminating duplicates / corrupted entries matching an archive)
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
        'Archives Repaired & Synced',
        `${finalList.length} clean transaction(s) total (${removedDuplicates} corrupted duplicate(s) cleaned).`,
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
        'Repair Failed',
        this.extractError(err, 'Unable to rebuild transactions from archives.'),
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
        return 'Google Drive API is not enabled on your Google Cloud Console project (APIs & Services → Library → Google Drive API → Enable).';
      }
      if (
        reason === 'insufficientPermissions' ||
        reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' ||
        rawMessage.includes('insufficient authentication scopes')
      ) {
        return 'Missing Google Drive permission: sign out and sign in again, making sure to check the Google Drive access box on the consent screen.';
      }
      if (rawMessage) {
        return `Google Drive (${err.status}): ${rawMessage}`;
      }
    }
    if (err instanceof Error && err.message) {
      return err.message;
    }
    return fallback;
  }
}
