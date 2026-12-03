import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { BudgetStateService } from '../../core/services/budget-state.service';
import {
  CategorizationEngineService,
  ParetoGroup,
  normalizeIban,
  normalizeSearchText,
} from '../../core/services/categorization-engine.service';
import { ToastService } from '../../core/services/toast.service';
import { TransactionDetailModalComponent } from '../../shared/components/transaction-detail-modal.component';
import {
  Category,
  FileTag,
  IbanGroup,
  Transaction,
  UNCATEGORIZED_ID,
  compareTransactionsByDateDesc,
  getCategoryAncestorIds,
  getCategoryAndDescendantIds,
} from '../../models';
import { CategoryFormModalComponent } from './components/category-form-modal/category-form-modal.component';
import { CategorySidebarComponent } from './components/category-sidebar/category-sidebar.component';
import { IbanGroupModalComponent } from './components/iban-group-modal/iban-group-modal.component';
import { RuleBuilderModalComponent } from './components/rule-builder-modal/rule-builder-modal.component';
import { TransactionEmptyStateComponent } from './components/transaction-empty-state/transaction-empty-state.component';
import { TransactionFiltersComponent } from './components/transaction-filters/transaction-filters.component';
import { TransactionGroupedListComponent } from './components/transaction-grouped-list/transaction-grouped-list.component';
import { TransactionListComponent } from './components/transaction-list/transaction-list.component';
import { TransactionSelectionBarComponent } from './components/transaction-selection-bar/transaction-selection-bar.component';
import {
  AccountSummaryPill,
  CategoryFormSubmitEvent,
  CategoryTreeStatNode,
  INTERACCOUNT_CATEGORY_ID,
  IbanGroupSubmitEvent,
  InlineCategoryOverrideEvent,
  RowCheckboxClickEvent,
  RuleModalCategorizeEvent,
  RuleModalInterAccountEvent,
  SelectionSummary,
  SortMode,
  TransactionAdvancedFilters,
  TransactionSummary,
  ViewMode,
  buildAccountSummaryPills,
  buildCategoryTreeStats,
  buildIbanGroupMap,
  collectExpandableCategoryIds,
  countActiveAdvancedFilters,
  matchesTransactionSearch,
  parseOptionalNumber,
  toggleSetItem,
} from './transactions.models';

export { INTERACCOUNT_CATEGORY_ID } from './transactions.models';

@Component({
  selector: 'app-transactions',
  standalone: true,
  imports: [
    DecimalPipe,
    RouterLink,
    CategorySidebarComponent,
    TransactionFiltersComponent,
    TransactionEmptyStateComponent,
    TransactionListComponent,
    TransactionGroupedListComponent,
    TransactionSelectionBarComponent,
    RuleBuilderModalComponent,
    CategoryFormModalComponent,
    IbanGroupModalComponent,
    TransactionDetailModalComponent,
  ],
  templateUrl: './transactions.component.html',
})
export class TransactionsComponent implements OnInit {
  readonly state = inject(BudgetStateService);
  private readonly engine = inject(CategorizationEngineService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  readonly UNCATEGORIZED_ID = UNCATEGORIZED_ID;
  readonly INTERACCOUNT_CATEGORY_ID = INTERACCOUNT_CATEGORY_ID;

  // Navigation catégories
  readonly selectedCategory = signal<string>(UNCATEGORIZED_ID);
  readonly collapsedParents = signal<Set<string>>(new Set());

  // Modales CRUD catégories, règles, groupes IBAN & détail
  readonly isCategoryModalOpen = signal<boolean>(false);
  readonly editingCategory = signal<Category | null>(null);
  readonly subcategoryInitialParent = signal<Category | null>(null);
  readonly isRuleModalOpen = signal<boolean>(false);
  readonly ruleModalSourceTransactions = signal<Transaction[]>([]);
  readonly isIbanGroupModalOpen = signal<boolean>(false);
  readonly ibanGroupModalSourceTxs = signal<Transaction[]>([]);
  readonly detailTransaction = signal<Transaction | null>(null);

  // Recherche, filtres avancés & affichage
  readonly searchText = signal<string>('');
  readonly searchAllCategories = signal<boolean>(false);
  readonly selectedAccountIban = signal<string>('all');
  readonly selectedFileTag = signal<string>('all');
  readonly minAmount = signal<string | number | null>(null);
  readonly maxAmount = signal<string | number | null>(null);
  readonly dateFrom = signal<string | null>(null);
  readonly dateTo = signal<string | null>(null);
  readonly filtersExpanded = signal<boolean>(false);
  readonly viewMode = signal<ViewMode>('list');
  readonly sortMode = signal<SortMode>('date_desc');
  readonly pageSize = signal<number>(50);
  readonly expandedGroups = signal<Set<string>>(new Set());

  // Sélection multiple
  readonly selectedIds = signal<Set<string>>(new Set());
  private lastClickedTxIndex: number | null = null;

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    const catParam = params.get('category');

    if (catParam) {
      this.selectedCategory.set(catParam);
    } else {
      this.selectedCategory.set(this.state.uncategorizedCount() > 0 ? UNCATEGORIZED_ID : 'all');
    }

    const qParam = params.get('q');
    if (qParam) this.searchText.set(qParam);

    let hasAdvancedParam = false;
    const setIfPresent = (key: string, apply: (val: string) => void) => {
      const val = params.get(key);
      if (val !== null && val !== '') {
        apply(val);
        hasAdvancedParam = true;
      }
    };

    setIfPresent('from', (v) => this.dateFrom.set(v));
    setIfPresent('to', (v) => this.dateTo.set(v));
    setIfPresent('account', (v) => this.selectedAccountIban.set(v));
    setIfPresent('tag', (v) => this.selectedFileTag.set(v));
    setIfPresent('min', (v) => this.minAmount.set(v));
    setIfPresent('max', (v) => this.maxAmount.set(v));

    if (hasAdvancedParam) {
      this.filtersExpanded.set(true);
    }
  }

  readonly baseTransactions = computed<Transaction[]>(() => this.state.transactions());

  readonly fileTagByTxId = computed<Map<string, FileTag>>(() => {
    const map = new Map<string, FileTag>();
    for (const tx of this.baseTransactions()) {
      const tag = this.state.getTransactionFileTag(tx);
      if (tag) map.set(tx.id, tag);
    }
    return map;
  });

  readonly ibanGroupByIban = computed<Map<string, IbanGroup>>(() =>
    buildIbanGroupMap(this.state.ibanGroups()),
  );

  readonly advancedFilters = computed<TransactionAdvancedFilters>(() => ({
    accountIban: this.selectedAccountIban(),
    fileTag: this.selectedFileTag(),
    minAmount: this.minAmount(),
    maxAmount: this.maxAmount(),
    dateFrom: this.dateFrom(),
    dateTo: this.dateTo(),
  }));

  readonly accountSummaryPills = computed<AccountSummaryPill[]>(() =>
    buildAccountSummaryPills(this.baseTransactions(), this.fileTagByTxId()),
  );

  readonly attributeFilteredBase = computed<Transaction[]>(() => {
    const f = this.advancedFilters();
    const min = parseOptionalNumber(f.minAmount);
    const max = parseOptionalNumber(f.maxAmount);
    const tagMap = this.fileTagByTxId();

    return this.baseTransactions().filter((tx) => {
      if (f.dateFrom && tx.date < f.dateFrom) return false;
      if (f.dateTo && tx.date > f.dateTo) return false;
      if (f.accountIban !== 'all' && (tx.accountIban?.trim() || '__missing__') !== f.accountIban) {
        return false;
      }
      if (f.fileTag !== 'all') {
        const txTag = tagMap.get(tx.id) ?? null;
        if (f.fileTag === 'untagged' ? Boolean(txTag) : txTag?.id !== f.fileTag) return false;
      }
      if (min !== null && tx.amount < min) return false;
      if (max !== null && tx.amount > max) return false;
      return true;
    });
  });

  readonly activeAdvancedFilterCount = computed<number>(() =>
    countActiveAdvancedFilters(this.advancedFilters()),
  );

  readonly hasActiveAdvancedFilters = computed<boolean>(() => this.activeAdvancedFilterCount() > 0);

  readonly uncategorizedStats = computed(() => {
    const validIds = new Set(this.state.rules().categories.map((c) => c.id));
    const list = this.attributeFilteredBase().filter((tx) =>
      this.engine.isUncategorized(tx, validIds),
    );
    return { count: list.length, net: list.reduce((s, tx) => s + tx.amount, 0) };
  });

  readonly interAccountStats = computed(() => {
    const list = this.attributeFilteredBase().filter((tx) => Boolean(tx.ignoredTransfer));
    return { count: list.length, net: list.reduce((s, tx) => s + tx.amount, 0) };
  });

  readonly categoryTreeStats = computed<CategoryTreeStatNode[]>(() =>
    buildCategoryTreeStats(this.attributeFilteredBase(), this.state.categoryTree()),
  );

  readonly selectedCategoryMeta = computed(() => {
    const cat = this.selectedCategory();
    if (cat === UNCATEGORIZED_ID) return { label: 'Sans catégorie', color: '#f59e0b' };
    if (cat === INTERACCOUNT_CATEGORY_ID) {
      return { label: 'Transactions intercompte', color: '#0284c7' };
    }
    if (cat === 'all') return { label: 'Toutes les catégories', color: '#6366f1' };
    return {
      label: this.state.getCategoryFullLabel(cat, 'Catégorie'),
      color: this.state.getCategoryColor(cat, '#6366f1'),
    };
  });

  readonly defaultRuleCategoryId = computed<string>(() => {
    const cat = this.selectedCategory();
    return cat !== 'all' &&
      cat !== UNCATEGORIZED_ID &&
      cat !== INTERACCOUNT_CATEGORY_ID &&
      this.state.categoryMap().has(cat)
      ? cat
      : '';
  });

  readonly categoryScopedTransactions = computed<Transaction[]>(() => {
    const cat = this.selectedCategory();
    const scopedBase = this.attributeFilteredBase();
    if (cat === 'all') return scopedBase;
    if (cat === INTERACCOUNT_CATEGORY_ID) {
      return scopedBase.filter((tx) => Boolean(tx.ignoredTransfer));
    }

    const categories = this.state.rules().categories;
    if (cat === UNCATEGORIZED_ID) {
      const validIds = new Set(categories.map((c) => c.id));
      return scopedBase.filter((tx) => this.engine.isUncategorized(tx, validIds));
    }

    const allowed = getCategoryAndDescendantIds(cat, categories);
    return scopedBase.filter(
      (tx) => !tx.ignoredTransfer && Boolean(tx.categoryId && allowed.has(tx.categoryId)),
    );
  });

  readonly globalSearchMatchCount = computed<number>(() => {
    const q = normalizeSearchText(this.searchText());
    const scopedBase = this.attributeFilteredBase();
    if (!q) return scopedBase.length;
    return scopedBase.filter((tx) => this.matchesSearch(tx, q)).length;
  });

  readonly filteredTransactions = computed<Transaction[]>(() => {
    const q = normalizeSearchText(this.searchText());
    const source =
      q && this.searchAllCategories()
        ? this.attributeFilteredBase()
        : this.categoryScopedTransactions();
    const matched = q ? source.filter((tx) => this.matchesSearch(tx, q)) : [...source];

    switch (this.sortMode()) {
      case 'amount_desc':
        return matched.sort(
          (a, b) => Math.abs(b.amount) - Math.abs(a.amount) || compareTransactionsByDateDesc(a, b),
        );
      case 'name_asc':
        return matched.sort((a, b) => {
          const na = (a.merchantName || a.counterpartyName || '').toLowerCase();
          const nb = (b.merchantName || b.counterpartyName || '').toLowerCase();
          return na.localeCompare(nb) || compareTransactionsByDateDesc(a, b);
        });
      case 'date_desc':
      default:
        return matched.sort(compareTransactionsByDateDesc);
    }
  });

  readonly visibleTransactions = computed(() =>
    this.filteredTransactions().slice(0, this.pageSize()),
  );

  readonly groupedTransactions = computed<ParetoGroup[]>(() =>
    this.engine.buildTransactionGroups(this.filteredTransactions(), this.state.ibanGroups()),
  );

  readonly filteredSummary = computed<TransactionSummary>(() => {
    let inflows = 0;
    let outflows = 0;
    for (const tx of this.filteredTransactions()) {
      if (tx.amount >= 0) inflows += tx.amount;
      else outflows += Math.abs(tx.amount);
    }
    return { inflows, outflows, net: inflows - outflows };
  });

  readonly selectedTransactions = computed<Transaction[]>(() => {
    const ids = this.selectedIds();
    return ids.size === 0 ? [] : this.baseTransactions().filter((tx) => ids.has(tx.id));
  });

  readonly selectionSummary = computed<SelectionSummary>(() => {
    const ibans = new Set<string>();
    const stems = new Set<string>();
    let noIbanCount = 0;
    let totalSigned = 0;

    for (const tx of this.selectedTransactions()) {
      totalSigned += tx.amount;
      const iban = normalizeIban(tx.counterpartyIban);
      if (iban) {
        ibans.add(iban);
      } else {
        noIbanCount++;
        stems.add(this.engine.extractGroupStem(tx).toLowerCase());
      }
    }

    return {
      ibanCount: ibans.size,
      noIbanCount,
      estimatedRuleCount: ibans.size + stems.size,
      totalSigned,
    };
  });

  readonly allFilteredSelected = computed(() => {
    const filtered = this.filteredTransactions();
    const ids = this.selectedIds();
    return filtered.length > 0 && filtered.every((tx) => ids.has(tx.id));
  });

  readonly someFilteredSelected = computed(() => {
    const ids = this.selectedIds();
    return this.filteredTransactions().some((tx) => ids.has(tx.id));
  });

  // --- Détail transaction ---
  openTransactionDetail(tx: Transaction): void {
    this.detailTransaction.set(tx);
  }

  closeTransactionDetail(): void {
    this.detailTransaction.set(null);
  }

  onDetailCreateRule(tx: Transaction): void {
    this.closeTransactionDetail();
    this.openRuleModalForTransactions([tx]);
  }

  onDetailGroupIban(tx: Transaction): void {
    this.closeTransactionDetail();
    this.openIbanGroupModalForTransactions([tx]);
  }

  // --- CRUD Catégories ---
  openCreateCategoryModal(): void {
    this.editingCategory.set(null);
    this.subcategoryInitialParent.set(null);
    this.isCategoryModalOpen.set(true);
  }

  openAddSubcategoryModal(parent: Category): void {
    this.editingCategory.set(null);
    this.subcategoryInitialParent.set(parent);
    this.isCategoryModalOpen.set(true);
  }

  openEditCategoryModal(category: Category): void {
    this.editingCategory.set(category);
    this.subcategoryInitialParent.set(null);
    this.isCategoryModalOpen.set(true);
  }

  closeCategoryModal(): void {
    this.isCategoryModalOpen.set(false);
    this.editingCategory.set(null);
    this.subcategoryInitialParent.set(null);
  }

  async onCategoryFormSubmitted(event: CategoryFormSubmitEvent): Promise<void> {
    const current = this.state.rules();
    const { editingCategoryId, name, parentId, color, isInternalTransfer } = event;

    let updatedCategories: Category[];
    if (editingCategoryId) {
      const forbiddenParents = getCategoryAndDescendantIds(editingCategoryId, current.categories);
      updatedCategories = current.categories.map((c) => {
        if (c.id !== editingCategoryId) return c;
        const next: Category = { ...c, name, color, isInternalTransfer };
        if (parentId && !forbiddenParents.has(parentId)) next.parentId = parentId;
        else delete next.parentId;
        return next;
      });
    } else {
      const prefix = parentId ? `${parentId}-` : '';
      const slugBase =
        name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || this.state.generateId('cat');
      const slug = `${prefix}${slugBase}`;
      const uniqueId = current.categories.some((c) => c.id === slug)
        ? `${slug}-${Date.now().toString(36).slice(-4)}`
        : slug;

      const created: Category = { id: uniqueId, name, color, isInternalTransfer };
      if (parentId) created.parentId = parentId;
      updatedCategories = [...current.categories, created];
    }

    const ok = await this.state.updateRulesAndRecategorize(
      { ...current, categories: updatedCategories },
      editingCategoryId ? `Catégorie « ${name} » mise à jour.` : `Catégorie « ${name} » créée.`,
    );

    if (ok) {
      if (parentId) {
        const toExpand = [parentId, ...getCategoryAncestorIds(parentId, this.state.categoryMap())];
        this.collapsedParents.update((curr) => {
          const next = new Set(curr);
          for (const id of toExpand) next.delete(id);
          return next;
        });
      }
      this.closeCategoryModal();
    }
  }

  async deleteCategory(cat: Category): Promise<void> {
    const current = this.state.rules();
    const idsToRemove = getCategoryAndDescendantIds(cat.id, current.categories);
    const descendantCount = idsToRemove.size - 1;
    const confirmMsg =
      descendantCount > 0
        ? `Supprimer la catégorie « ${cat.name} » ainsi que ses ${descendantCount} sous-catégorie(s) ?`
        : `Supprimer la catégorie « ${cat.name} » ?`;
    if (!window.confirm(confirmMsg)) return;

    const updatedIbanRules = { ...current.ibanRules };
    for (const [iban, target] of Object.entries(updatedIbanRules)) {
      if (idsToRemove.has(target.categoryId)) delete updatedIbanRules[iban];
    }

    const ok = await this.state.updateRulesAndRecategorize(
      {
        ...current,
        categories: current.categories.filter((c) => !idsToRemove.has(c.id)),
        ibanRules: updatedIbanRules,
        keywordRules: current.keywordRules.filter((r) => !idsToRemove.has(r.categoryId)),
      },
      `Catégorie « ${cat.name} » supprimée.`,
    );

    if (ok && idsToRemove.has(this.selectedCategory())) {
      this.selectedCategory.set('all');
    }
  }

  // --- Navigation catégories & filtres ---
  selectCategory(categoryId: string): void {
    this.selectedCategory.set(categoryId);
    this.searchAllCategories.set(false);
    this.resetViewAnchor();
  }

  toggleParentExpanded(parentId: string): void {
    this.collapsedParents.update((curr) => toggleSetItem(curr, parentId));
  }

  toggleAllCategoriesExpanded(): void {
    const expandableIds = collectExpandableCategoryIds(this.categoryTreeStats());
    const collapsed = this.collapsedParents();
    const allExpanded = expandableIds.every((id) => !collapsed.has(id));
    this.collapsedParents.set(allExpanded ? new Set(expandableIds) : new Set());
  }

  onSearchChange(value: string): void {
    this.searchText.set(value);
    this.resetViewAnchor();
    if (!value.trim()) this.searchAllCategories.set(false);
  }

  onSearchAllCategoriesChange(enabled: boolean): void {
    this.searchAllCategories.set(enabled);
    this.pageSize.set(50);
  }

  clearSearch(): void {
    this.searchText.set('');
    this.searchAllCategories.set(false);
    this.resetViewAnchor();
  }

  onAccountFilterChange(accountKey: string): void {
    this.selectedAccountIban.set(accountKey);
    this.resetViewAnchor();
  }

  toggleAccountFilter(accountKey: string): void {
    this.onAccountFilterChange(this.selectedAccountIban() === accountKey ? 'all' : accountKey);
  }

  onFileTagFilterChange(tagId: string): void {
    this.selectedFileTag.set(tagId);
    this.resetViewAnchor();
  }

  onMinAmountChange(value: string | number | null): void {
    this.minAmount.set(value);
    this.resetViewAnchor();
  }

  onMaxAmountChange(value: string | number | null): void {
    this.maxAmount.set(value);
    this.resetViewAnchor();
  }

  onDateFromChange(value: string | null): void {
    this.dateFrom.set(value || null);
    this.resetViewAnchor();
  }

  onDateToChange(value: string | null): void {
    this.dateTo.set(value || null);
    this.resetViewAnchor();
  }

  resetAdvancedFilters(): void {
    this.selectedAccountIban.set('all');
    this.selectedFileTag.set('all');
    this.minAmount.set(null);
    this.maxAmount.set(null);
    this.dateFrom.set(null);
    this.dateTo.set(null);
    this.resetViewAnchor();
  }

  resetAllFilters(): void {
    this.searchText.set('');
    this.searchAllCategories.set(false);
    this.resetAdvancedFilters();
  }

  searchByIban(iban: string): void {
    this.searchText.set(normalizeIban(iban));
    this.resetViewAnchor();
  }

  searchByIbanGroup(group: IbanGroup): void {
    this.searchText.set(group.name);
    this.resetViewAnchor();
  }

  showMore(): void {
    this.pageSize.update((n) => n + 50);
  }

  showAll(): void {
    this.pageSize.set(this.filteredTransactions().length);
  }

  toggleExpandedGroup(groupKey: string): void {
    this.expandedGroups.update((curr) => toggleSetItem(curr, groupKey));
  }

  // --- Sélection multiple ---
  toggleSingleTx(id: string): void {
    this.selectedIds.update((curr) => toggleSetItem(curr, id));
  }

  onRowCheckboxClick(event: RowCheckboxClickEvent): void {
    const visible = this.visibleTransactions();
    const willSelect = !this.selectedIds().has(event.txId);

    if (event.shiftKey && this.lastClickedTxIndex !== null) {
      const start = Math.min(this.lastClickedTxIndex, event.rowIndex);
      const end = Math.max(this.lastClickedTxIndex, event.rowIndex);
      this.selectedIds.update((curr) => {
        const next = new Set(curr);
        for (let i = start; i <= end; i++) {
          const id = visible[i]?.id;
          if (!id) continue;
          if (willSelect) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    } else {
      this.toggleSingleTx(event.txId);
    }

    this.lastClickedTxIndex = event.rowIndex;
  }

  toggleSelectAllFiltered(): void {
    const filtered = this.filteredTransactions();
    const allSelected = this.allFilteredSelected();
    this.selectedIds.update((curr) => {
      const next = new Set(curr);
      for (const tx of filtered) {
        if (allSelected) next.delete(tx.id);
        else next.add(tx.id);
      }
      return next;
    });
    this.lastClickedTxIndex = null;
  }

  toggleGroupSelection(group: ParetoGroup): void {
    const ids = this.selectedIds();
    const fullySelected =
      group.transactions.length > 0 && group.transactions.every((tx) => ids.has(tx.id));
    this.selectedIds.update((curr) => {
      const next = new Set(curr);
      for (const tx of group.transactions) {
        if (fullySelected) next.delete(tx.id);
        else next.add(tx.id);
      }
      return next;
    });
  }

  clearSelection(): void {
    this.selectedIds.set(new Set());
    this.lastClickedTxIndex = null;
  }

  // --- Catégorisation manuelle & intercompte ---
  async onInlineCategoryOverride(event: InlineCategoryOverrideEvent): Promise<void> {
    await this.state.setManualCategoryOverride(
      event.txId,
      event.categoryId === UNCATEGORIZED_ID ? null : event.categoryId,
    );
  }

  async applyQuickManualBatch(categoryId: string): Promise<void> {
    const ids = this.selectedTransactions().map((tx) => tx.id);
    if (!categoryId || ids.length === 0) return;

    const ok = await this.state.setManualCategoryOverrideBatch(ids, categoryId);
    if (ok) this.clearSelection();
  }

  async markGroupAsInterAccount(group: ParetoGroup): Promise<void> {
    if (!group.iban) return;
    const source = group.sampleAccountIban;
    const msg = source
      ? `Marquer comme intercompte tous les transferts bidirectionnels entre ${source} et ${group.iban} (${group.displayLabel}) ?`
      : `Marquer comme intercompte tous les transferts impliquant le compte ${group.iban} (${group.displayLabel}) ?`;
    if (!window.confirm(msg)) return;

    const ok = await this.state.addInterAccountRule({
      label: group.suggestedMerchant || group.displayLabel,
      source,
      destination: group.iban,
      bidirectional: true,
    });
    if (ok) this.deselectIds(group.transactions.map((tx) => tx.id));
  }

  // --- Modales IBAN & règles ---
  openIbanGroupModal(): void {
    this.openIbanGroupModalForTransactions(this.selectedTransactions());
  }

  openIbanGroupModalForTransactions(txs: Transaction[]): void {
    if (!txs.some((tx) => Boolean(normalizeIban(tx.counterpartyIban)))) {
      this.toast.info(
        'Aucun IBAN détecté',
        'Sélectionnez au moins une transaction disposant d’un IBAN de contrepartie.',
      );
      return;
    }
    this.ibanGroupModalSourceTxs.set(txs);
    this.isIbanGroupModalOpen.set(true);
  }

  closeIbanGroupModal(): void {
    this.isIbanGroupModalOpen.set(false);
  }

  async onIbanGroupSubmitted(event: IbanGroupSubmitEvent): Promise<void> {
    const result = await this.state.assignIbansToGroup(
      event.groupId
        ? { ibans: event.ibans, groupId: event.groupId }
        : { ibans: event.ibans, newGroupName: event.newGroupName },
    );
    if (result) {
      this.deselectIds(event.processedTxIds);
      this.closeIbanGroupModal();
    }
  }

  openRuleModal(): void {
    this.openRuleModalForTransactions(this.selectedTransactions());
  }

  openRuleModalForTransactions(txs: Transaction[]): void {
    if (txs.length === 0) return;
    this.ruleModalSourceTransactions.set(txs);
    this.isRuleModalOpen.set(true);
  }

  closeRuleModal(): void {
    this.isRuleModalOpen.set(false);
  }

  async onRuleModalCategorizeSubmitted(event: RuleModalCategorizeEvent): Promise<void> {
    const ok = await this.state.addRulesBatchAndRecategorize(event.entries, {
      clearManualOverrideIds: event.clearManualOverrideIds,
    });
    if (ok) {
      this.deselectIds(event.processedTxIds);
      this.closeRuleModal();
    }
  }

  async onRuleModalInterAccountSubmitted(event: RuleModalInterAccountEvent): Promise<void> {
    const ok = await this.state.addInterAccountRulesBatch(event.rules);
    if (ok) {
      this.deselectIds(event.processedTxIds);
      this.closeRuleModal();
    }
  }

  private resetViewAnchor(): void {
    this.pageSize.set(50);
    this.lastClickedTxIndex = null;
  }

  private deselectIds(ids: Iterable<string>): void {
    const toRemove = new Set(ids);
    this.selectedIds.update((curr) => {
      const next = new Set(curr);
      for (const id of toRemove) next.delete(id);
      return next;
    });
  }

  private matchesSearch(tx: Transaction, normQuery: string): boolean {
    return matchesTransactionSearch(
      tx,
      normQuery,
      this.fileTagByTxId().get(tx.id),
      this.ibanGroupByIban().get(normalizeIban(tx.counterpartyIban)),
    );
  }
}
