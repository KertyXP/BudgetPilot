import { Injectable, computed, inject, signal } from '@angular/core';
import {
  Category,
  CategoryUpsertPayload,
  DEFAULT_CATEGORIES,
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
  buildIbanGroupMap,
  compareTransactionsByDateDesc,
  createDefaultRulesConfig,
  deleteCategoryFromConfig,
  flattenCategoryTree,
  generateShortId,
  getCategoryEffectiveColor,
  getCategoryFullLabel,
  normalizeIban,
  normalizeSearchText,
  upsertCategoryInConfig,
} from '../../models';
import { extractDriveError } from '../drive/drive-error.utils';
import { GoogleDriveService } from '../drive/google-drive.service';
import { BatchRuleEntry, CategorizationEngineService } from './categorization-engine.service';
import { ToastService } from './toast.service';
import {
  ParsedArchiveInput,
  TransactionReconciliationService,
  UploadedCsvFileMeta,
} from './transaction-reconciliation.service';

const LAST_PROJECT_STORAGE_KEY = 'budgetpilot_last_project_id';

export interface DriveConflictState {
  fileType: DriveDataFileType;
  localModifiedTime: string;
  remoteModifiedTime: string;
  forceAction: () => Promise<void>;
}

export interface RawImportFileInput {
  fileName: string;
  rawText: string;
  tagId?: string;
  archiveFileId?: string;
  accountIbans?: string[];
  transactionIds?: string[];
}

export interface ImportCommitSummary {
  imported: number;
  duplicates: number;
  enriched: number;
}

@Injectable({ providedIn: 'root' })
export class BudgetStateService {
  private readonly drive = inject(GoogleDriveService);
  private readonly engine = inject(CategorizationEngineService);
  private readonly reconciliation = inject(TransactionReconciliationService);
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
  readonly ibanGroupByIban = computed(() => buildIbanGroupMap(this.ibanGroups()));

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

  readonly fileTagByTxId = computed<Map<string, FileTag>>(() => {
    const map = new Map<string, FileTag>();
    const tagMap = this.fileTagMap();
    if (tagMap.size === 0) return map;

    const byFile = this.importedFileTags();
    const byAccount = this.accountFileTags();
    for (const tx of this._transactions()) {
      const tag = this.resolveTransactionFileTag(tx, tagMap, byFile, byAccount);
      if (tag) map.set(tx.id, tag);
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

  /** Number of suspected legacy duplicate transactions */
  readonly suspectedDuplicateCount = computed(() =>
    this.reconciliation.countSuspectedDuplicates(this._transactions()),
  );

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
    const validIds = new Set(this.categoryMap().keys());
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
   * 2. fallback via `tx.accountIban` -> `accountFileTags`
   */
  getTransactionFileTag(tx: Transaction): FileTag | null {
    const tagMap = this.fileTagMap();
    if (tagMap.size === 0) return null;
    return this.resolveTransactionFileTag(
      tx,
      tagMap,
      this.importedFileTags(),
      this.accountFileTags(),
    );
  }

  // --- Project Lifecycle ---

  async loadProjects(): Promise<DriveProject[]> {
    this._isLoadingProjects.set(true);
    this._syncError.set(null);
    try {
      const list = await this.drive.listProjects();
      this._projects.set(list);
      return list;
    } catch (err) {
      const msg = extractDriveError(err, 'Unable to list your Google Drive projects.');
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
      const msg = extractDriveError(err, 'Failed to create project.');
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
      const msg = extractDriveError(err, `Unable to open project "${project.name}".`);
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

  // --- Rules & Categories Mutations ---

  /**
   * Saves rules, recategorizes all transactions in memory,
   * and syncs `rules.json` + `transactions.json` to Google Drive.
   */
  async updateRulesAndRecategorize(
    newRules: RulesConfig,
    successMessage = 'Rules saved to Google Drive.',
    forceOverwrite = false,
    clearManualOverrideIds?: string[],
  ): Promise<boolean> {
    const result = await this.runDriveSave(
      async (files) => {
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

        const newTxModTime = await this.drive.saveJsonFile(
          files.transactionsFileId,
          this.createTransactionsPayload(recategorized),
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
      },
      {
        errorTitle: 'Save Error',
        errorFallback: 'Failed to save to Drive.',
        retryForce: async () => {
          await this.updateRulesAndRecategorize(
            newRules,
            successMessage,
            true,
            clearManualOverrideIds,
          );
        },
      },
    );

    return Boolean(result);
  }

  /**
   * Creates or updates a category and syncs to Google Drive.
   */
  async saveCategory(payload: CategoryUpsertPayload): Promise<boolean> {
    const name = payload.name.trim();
    if (!name) return false;

    const updatedRules = upsertCategoryInConfig(this._rules(), payload, (p) => this.generateId(p));
    return this.updateRulesAndRecategorize(
      updatedRules,
      payload.editingCategoryId ? `Category "${name}" updated.` : `Category "${name}" created.`,
    );
  }

  /**
   * Updates a single category's color.
   */
  async updateCategoryColor(cat: Category, nextColor: string): Promise<boolean> {
    if (!nextColor || nextColor === cat.color) return false;
    const current = this._rules();
    const updatedCategories = current.categories.map((c) =>
      c.id === cat.id ? { ...c, color: nextColor } : c,
    );
    return this.updateRulesAndRecategorize(
      { ...current, categories: updatedCategories },
      `Color of "${cat.name}" updated.`,
    );
  }

  /**
   * Deletes a category, all its descendants, and cascades removal to IBAN & keyword rules.
   */
  async deleteCategory(cat: Category): Promise<Set<string> | null> {
    const { updatedRules, removedIds } = deleteCategoryFromConfig(this._rules(), cat.id);
    const ok = await this.updateRulesAndRecategorize(
      updatedRules,
      `Category "${cat.name}" deleted.`,
    );
    return ok ? removedIds : null;
  }

  /**
   * Replaces categories with the default 2-level BNP Paribas Fortis template.
   */
  async applyDefaultCategoryTemplate(): Promise<boolean> {
    const current = this._rules();
    return this.updateRulesAndRecategorize(
      { ...current, categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })) },
      'Fortis 2-level category template applied.',
    );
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
        const matchesKey = (r: KeywordRule) =>
          isRegex
            ? r.isRegex && r.pattern.trim() === pattern
            : !r.isRegex && normalizeSearchText(r.pattern) === normKey;

        const existingIdx = updated.keywordRules.findIndex(matchesKey);
        if (existingIdx !== -1) {
          updated.keywordRules[existingIdx] = {
            ...updated.keywordRules[existingIdx],
            pattern,
            isRegex,
            merchant: merchant || pattern,
            categoryId: entry.categoryId,
          };
        } else {
          const dupNewIdx = newKeywordRules.findIndex(matchesKey);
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

  async addInterAccountRule(rule: Omit<IgnoredTransferRule, 'id'>): Promise<boolean> {
    return this.addInterAccountRulesBatch([rule]);
  }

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

  // --- IBAN Groups CRUD ---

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
      if (!existingGroups.some((g) => g.id === params.groupId)) return null;

      nextGroups = existingGroups
        .map((g) => {
          if (g.id === params.groupId) {
            targetGroup = { ...g, ibans: Array.from(new Set([...g.ibans, ...normalizedIbans])) };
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

    const msg = params.groupId
      ? `${normalizedIbans.length} IBAN(s) added to group "${targetGroup.name}".`
      : `Group "${targetGroup.name}" created with ${normalizedIbans.length} IBAN(s).`;

    const ok = await this.updateRulesAndRecategorize({ ...current, ibanGroups: nextGroups }, msg);
    return ok ? targetGroup : null;
  }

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

  async deleteIbanGroup(groupId: string): Promise<boolean> {
    const current = this._rules();
    const groups = current.ibanGroups ?? [];
    const target = groups.find((g) => g.id === groupId);
    if (!target) return false;

    return this.updateRulesAndRecategorize(
      { ...current, ibanGroups: groups.filter((g) => g.id !== groupId) },
      `IBAN group "${target.name}" deleted.`,
    );
  }

  // --- Manual Transaction Overrides ---

  async setManualCategoryOverride(
    transactionId: string,
    categoryId: string | null,
    merchantName?: string,
    forceOverwrite = false,
  ): Promise<boolean> {
    return this.saveManualOverrides(
      [transactionId],
      categoryId,
      {
        merchantName,
        forceOverwrite,
        toastTitle: 'Transaction Updated',
        toastMessage: () => 'Changes saved to Google Drive.',
        retryForce: async () => {
          await this.setManualCategoryOverride(transactionId, categoryId, merchantName, true);
        },
      },
    );
  }

  async setManualCategoryOverrideBatch(
    transactionIds: string[],
    categoryId: string | null,
    forceOverwrite = false,
  ): Promise<boolean> {
    return this.saveManualOverrides(transactionIds, categoryId, {
      forceOverwrite,
      toastTitle: 'Transactions Updated',
      toastMessage: (count) => `${count} transaction(s) manually categorized on Google Drive.`,
      retryForce: async () => {
        await this.setManualCategoryOverrideBatch(transactionIds, categoryId, true);
      },
    });
  }

  // --- File Tags ---

  async updateFileTags(
    fileTags: FileTag[],
    importedFileTags: Record<string, string>,
    accountFileTags?: Record<string, string>,
    successMessage?: string,
    forceOverwrite = false,
  ): Promise<boolean> {
    const currentRules = this._rules();
    const updatedRules: RulesConfig = {
      ...currentRules,
      fileTags,
      importedFileTags,
      accountFileTags: accountFileTags ?? { ...(currentRules.accountFileTags ?? {}) },
    };

    const result = await this.runDriveSave(
      async (files) => {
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
      },
      {
        errorTitle: 'Save Error',
        errorFallback: 'Failed to save to Drive.',
        retryForce: async () => {
          await this.updateFileTags(
            fileTags,
            importedFileTags,
            accountFileTags,
            successMessage,
            true,
          );
        },
      },
    );

    return Boolean(result);
  }

  // --- CSV Import & Archive Reconciliation ---

  async commitImportedTransactions(
    newTransactions: Transaction[],
    rawFiles: RawImportFileInput[],
    duplicateCount: number,
    forceOverwrite = false,
    allParsedTransactions?: Transaction[],
  ): Promise<ImportCommitSummary | null> {
    return this.runDriveSave(
      async (files) => {
        const rules = this._rules();
        const uploadedFiles: UploadedCsvFileMeta[] = [];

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
          if (driveFileId) {
            uploadedFiles.push({
              driveFileId,
              tagId: f.tagId,
              accountIbans: f.accountIbans,
              transactionIds: f.transactionIds,
            });
          }
        }

        const reconciled = this.reconciliation.reconcileImport({
          existingTransactions: this._transactions(),
          newTransactions,
          uploadedFiles,
          rules,
          allParsedTransactions,
        });

        let newTxModTime = files.transactionsModifiedTime;
        if (reconciled.importedCount > 0 || reconciled.enrichedCount > 0) {
          newTxModTime = await this.drive.saveJsonFile(
            files.transactionsFileId,
            this.createTransactionsPayload(reconciled.mergedTransactions),
            files.transactionsModifiedTime,
            'transactions',
            forceOverwrite,
          );
        }

        let latestRulesModTime = files.rulesModifiedTime;
        if (reconciled.hasNewFileTags) {
          const updatedRules: RulesConfig = {
            ...rules,
            importedFileTags: reconciled.updatedImportedFileTags,
            accountFileTags: reconciled.updatedAccountFileTags,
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

        this._transactions.set(reconciled.mergedTransactions);
        this._projectFiles.set({
          ...files,
          transactionsModifiedTime: newTxModTime,
          rulesModifiedTime: latestRulesModTime,
        });

        const summaryParts = [
          `${reconciled.importedCount} new transaction(s) imported`,
          `${duplicateCount} duplicate(s) skipped`,
        ];
        if (reconciled.enrichedCount > 0) {
          summaryParts.push(`${reconciled.enrichedCount} transaction(s) enriched`);
        }
        this.toast.success('Import Complete', `${summaryParts.join(', ')}.`);

        return {
          imported: reconciled.importedCount,
          duplicates: duplicateCount,
          enriched: reconciled.enrichedCount,
        };
      },
      {
        errorTitle: 'Import Failed',
        errorFallback: 'Unable to save transactions to Drive.',
        retryForce: async () => {
          await this.commitImportedTransactions(
            newTransactions,
            rawFiles,
            duplicateCount,
            true,
            allParsedTransactions,
          );
        },
      },
    );
  }

  async rebuildTransactionsFromArchives(
    archives: ParsedArchiveInput[],
    forceOverwrite = false,
  ): Promise<{ total: number; added: number; removedDuplicates: number } | null> {
    return this.runDriveSave(
      async (files) => {
        const rebuilt = this.reconciliation.rebuildFromArchives({
          existingTransactions: this._transactions(),
          archives,
          rules: this._rules(),
        });

        const newTxModTime = await this.drive.saveJsonFile(
          files.transactionsFileId,
          this.createTransactionsPayload(rebuilt.finalTransactions),
          files.transactionsModifiedTime,
          'transactions',
          forceOverwrite,
        );

        const newRulesModTime = await this.drive.saveJsonFile(
          files.rulesFileId,
          rebuilt.updatedRules,
          files.rulesModifiedTime,
          'rules',
          forceOverwrite,
        );

        this._rules.set(rebuilt.updatedRules);
        this._transactions.set(rebuilt.finalTransactions);
        this._projectFiles.set({
          ...files,
          transactionsModifiedTime: newTxModTime,
          rulesModifiedTime: newRulesModTime,
        });

        this.toast.success(
          'Archives Repaired & Synced',
          `${rebuilt.finalTransactions.length} clean transaction(s) total (${rebuilt.removedDuplicates} corrupted duplicate(s) cleaned).`,
        );

        return {
          total: rebuilt.finalTransactions.length,
          added: rebuilt.added,
          removedDuplicates: rebuilt.removedDuplicates,
        };
      },
      {
        errorTitle: 'Repair Failed',
        errorFallback: 'Unable to rebuild transactions from archives.',
        retryForce: async () => {
          await this.rebuildTransactionsFromArchives(archives, true);
        },
      },
    );
  }

  // --- Conflict Resolution ---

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
    return generateShortId(prefix);
  }

  // --- Private Helpers ---

  private async saveManualOverrides(
    transactionIds: string[],
    categoryId: string | null,
    options: {
      merchantName?: string;
      forceOverwrite: boolean;
      toastTitle: string;
      toastMessage: (changedCount: number) => string;
      retryForce: () => Promise<void>;
    },
  ): Promise<boolean> {
    if (transactionIds.length === 0) return false;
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
          merchantName:
            options.merchantName !== undefined
              ? options.merchantName.trim() || undefined
              : tx.merchantName,
          manualOverride: true,
        };
      })
      .sort(compareTransactionsByDateDesc);

    if (changedCount === 0) return false;

    const result = await this.runDriveSave(
      async (files) => {
        const newTxModTime = await this.drive.saveJsonFile(
          files.transactionsFileId,
          this.createTransactionsPayload(updatedList),
          files.transactionsModifiedTime,
          'transactions',
          options.forceOverwrite,
        );

        this._transactions.set(updatedList);
        this._projectFiles.set({ ...files, transactionsModifiedTime: newTxModTime });
        this.toast.success(options.toastTitle, options.toastMessage(changedCount));
        return true;
      },
      {
        errorTitle: 'Save Error',
        errorFallback: 'Failed to save to Drive.',
        retryForce: options.retryForce,
      },
    );

    return Boolean(result);
  }

  /**
   * Centralized optimistic-locking save wrapper: manages `_isSaving`, catches
   * `DriveConflictError` to open the conflict modal, and reports unexpected errors via toast.
   */
  private async runDriveSave<T>(
    operation: (files: ProjectFiles) => Promise<T>,
    options: {
      errorTitle: string;
      errorFallback: string;
      retryForce: () => Promise<void>;
    },
  ): Promise<T | null> {
    const files = this._projectFiles();
    if (!files) return null;

    this._isSaving.set(true);
    try {
      return await operation(files);
    } catch (err) {
      if (err instanceof DriveConflictError) {
        this._conflict.set({
          fileType: err.fileType,
          localModifiedTime: err.localModifiedTime,
          remoteModifiedTime: err.remoteModifiedTime,
          forceAction: options.retryForce,
        });
        return null;
      }
      this.toast.error(options.errorTitle, extractDriveError(err, options.errorFallback));
      return null;
    } finally {
      this._isSaving.set(false);
    }
  }

  private createTransactionsPayload(transactions: Transaction[]): TransactionsFile {
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      transactions,
    };
  }

  private resolveTransactionFileTag(
    tx: Transaction,
    tagMap: Map<string, FileTag>,
    importedFileTags: Record<string, string>,
    accountFileTags: Record<string, string>,
  ): FileTag | null {
    if (tx.sourceFileId) {
      const tagId = importedFileTags[tx.sourceFileId];
      if (tagId && tagMap.has(tagId)) {
        return tagMap.get(tagId) ?? null;
      }
    }

    const normAccount = normalizeIban(tx.accountIban);
    if (normAccount) {
      const tagId = accountFileTags[normAccount];
      if (tagId && tagMap.has(tagId)) {
        return tagMap.get(tagId) ?? null;
      }
    }

    return null;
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
}
