import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { BudgetStateService } from '../../core/services/budget-state.service';
import {
  BatchRuleEntry,
  CategorizationEngineService,
  normalizeIban,
} from '../../core/services/categorization-engine.service';
import { ToastService } from '../../core/services/toast.service';
import {
  Category,
  FileTag,
  IbanGroup,
  IgnoredTransferRule,
  RulesConfig,
  Transaction,
  UNCATEGORIZED_ID,
  buildCategoryTree,
  createDefaultRulesConfig,
  flattenCategoryTree,
  getCategoryEffectiveColor,
  getCategoryFullLabel,
} from '../../models';
import { CategoryFormModalComponent } from './components/category-form-modal/category-form-modal.component';
import { CategorySidebarComponent } from './components/category-sidebar/category-sidebar.component';
import { IbanGroupModalComponent } from './components/iban-group-modal/iban-group-modal.component';
import { RuleBuilderModalComponent } from './components/rule-builder-modal/rule-builder-modal.component';
import { INTERACCOUNT_CATEGORY_ID, TransactionsComponent } from './transactions.component';

describe('TransactionsComponent', () => {
  function setup(
    initialTransactions: Transaction[],
    options?: {
      fileTags?: FileTag[];
      txTagById?: Record<string, string>;
      queryParams?: Record<string, string>;
    },
  ) {
    const initialRules = createDefaultRulesConfig();
    if (options?.fileTags) {
      initialRules.fileTags = options.fileTags;
    }
    const rules = signal<RulesConfig>(initialRules);
    const transactions = signal<Transaction[]>(initialTransactions);

    const categoryMap = computed(() => {
      const map = new Map<string, Category>();
      for (const c of rules().categories) map.set(c.id, c);
      return map;
    });

    const engine = new CategorizationEngineService();
    const activeTransactions = computed(() => transactions().filter((tx) => !tx.ignoredTransfer));
    const interAccountTransactions = computed(() =>
      transactions().filter((tx) => Boolean(tx.ignoredTransfer)),
    );
    const uncategorizedTransactions = computed(() => {
      const validIds = new Set(rules().categories.map((c) => c.id));
      return activeTransactions().filter((tx) => engine.isUncategorized(tx, validIds));
    });

    const fileTags = computed<FileTag[]>(() => rules().fileTags ?? []);
    const getTransactionFileTag = (tx: Transaction): FileTag | null => {
      const tagId = options?.txTagById?.[tx.id];
      if (!tagId) return null;
      return fileTags().find((t) => t.id === tagId) ?? null;
    };

    const addRulesBatchAndRecategorize = vi.fn(
      async (_entries: BatchRuleEntry[], _options?: { clearManualOverrideIds?: string[] }) => true,
    );
    const updateRulesAndRecategorize = vi.fn(async (nextRules: RulesConfig) => {
      rules.set(nextRules);
      return true;
    });
    const setManualCategoryOverrideBatch = vi.fn(async () => true);
    const setManualCategoryOverride = vi.fn(async () => true);
    const addInterAccountRule = vi.fn(async () => true);
    const addInterAccountRulesBatch = vi.fn(
      async (_rules: Omit<IgnoredTransferRule, 'id'>[]) => true,
    );

    const ibanGroups = computed<IbanGroup[]>(() => rules().ibanGroups ?? []);
    const getIbanGroupForIban = (iban?: string | null): IbanGroup | null => {
      const norm = normalizeIban(iban);
      if (!norm) return null;
      return ibanGroups().find((g) => g.ibans.some((i) => normalizeIban(i) === norm)) ?? null;
    };

    const assignIbansToGroup = vi.fn(
      async (params: { ibans: string[]; groupId?: string; newGroupName?: string }) => {
        const normalizedIbans = Array.from(
          new Set(params.ibans.map((i) => normalizeIban(i)).filter(Boolean)),
        );
        const movingSet = new Set(normalizedIbans);
        const current = rules();
        const existing = current.ibanGroups ?? [];
        let result: IbanGroup | null = null;
        let nextGroups: IbanGroup[];

        if (params.groupId) {
          nextGroups = existing
            .map((g) => {
              if (g.id === params.groupId) {
                result = { ...g, ibans: Array.from(new Set([...g.ibans, ...normalizedIbans])) };
                return result;
              }
              return { ...g, ibans: g.ibans.filter((i) => !movingSet.has(normalizeIban(i))) };
            })
            .filter((g) => g.ibans.length > 0);
        } else {
          result = {
            id: `grp_${existing.length + 1}`,
            name: (params.newGroupName ?? '').trim(),
            ibans: normalizedIbans,
          };
          nextGroups = [
            result,
            ...existing
              .map((g) => ({
                ...g,
                ibans: g.ibans.filter((i) => !movingSet.has(normalizeIban(i))),
              }))
              .filter((g) => g.ibans.length > 0),
          ];
        }

        rules.set({ ...current, ibanGroups: nextGroups });
        return result;
      },
    );

    const failedTransactionIds = signal<ReadonlySet<string>>(new Set());
    const categoryTree = computed(() => buildCategoryTree(rules().categories));
    const mockState = {
      rules: rules.asReadonly(),
      transactions: transactions.asReadonly(),
      activeTransactions,
      interAccountTransactions,
      uncategorizedTransactions,
      uncategorizedCount: computed(() => uncategorizedTransactions().length),
      interAccountCount: computed(() => interAccountTransactions().length),
      categorizationRate: computed(() => {
        const total = activeTransactions().length;
        if (total === 0) return 100;
        return Math.round(((total - uncategorizedTransactions().length) / total) * 1000) / 10;
      }),
      isSaving: signal(false).asReadonly(),
      failedTransactionIds: failedTransactionIds.asReadonly(),
      categoryMap,
      categoryTree,
      flatCategoryOptions: computed(() => flattenCategoryTree(categoryTree())),
      level1Categories: computed(() => categoryTree().map((node) => node.category)),
      fileTags,
      ibanGroups,
      getIbanGroupForIban,
      getTransactionFileTag,
      getCategoryFullLabel: (id?: string, fallback = 'Uncategorized') =>
        getCategoryFullLabel(id, categoryMap(), fallback),
      getCategoryColor: (id?: string, fallback = '#94a3b8') =>
        getCategoryEffectiveColor(id, categoryMap(), fallback),
      addRulesBatchAndRecategorize,
      updateRulesAndRecategorize,
      setManualCategoryOverrideBatch,
      setManualCategoryOverride,
      addInterAccountRule,
      addInterAccountRulesBatch,
      assignIbansToGroup,
      generateId: (prefix = 'id') => `${prefix}_test`,
    };

    TestBed.configureTestingModule({
      imports: [TransactionsComponent],
      providers: [
        provideRouter([]),
        { provide: BudgetStateService, useValue: mockState },
        { provide: ToastService, useValue: { error: vi.fn(), success: vi.fn(), info: vi.fn() } },
        ...(options?.queryParams
          ? [
              {
                provide: ActivatedRoute,
                useValue: {
                  snapshot: {
                    queryParamMap: convertToParamMap(options.queryParams),
                  },
                },
              },
            ]
          : []),
      ],
    });

    const fixture = TestBed.createComponent(TransactionsComponent);
    fixture.detectChanges();
    return {
      fixture,
      component: fixture.componentInstance,
      failedTransactionIds,
      addRulesBatchAndRecategorize,
      updateRulesAndRecategorize,
      setManualCategoryOverrideBatch,
      addInterAccountRulesBatch,
      assignIbansToGroup,
    };
  }

  it('selects "Uncategorized" by default when uncategorized transactions exist and filters by category', () => {
    const { component } = setup([
      {
        id: 't1',
        date: '2026-11-01',
        amount: -35,
        currency: 'EUR',
        counterpartyIban: 'BE11111111111111',
        counterpartyName: 'PHARMACIE DU CENTRE',
        details: 'Paiement pharmacie',
        categoryId: UNCATEGORIZED_ID,
      },
      {
        id: 't2',
        date: '2026-11-02',
        amount: -48,
        currency: 'EUR',
        counterpartyName: 'BISTRO NAMUR',
        details: 'Restaurant',
        categoryId: 'alimentation-restaurants',
      },
      {
        id: 't3',
        date: '2026-11-03',
        amount: -120,
        currency: 'EUR',
        counterpartyName: 'DELHAIZE',
        details: 'Courses',
        categoryId: 'alimentation-courses',
      },
    ]);

    expect(component.selectedCategory()).toBe(UNCATEGORIZED_ID);
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['t1']);

    // Sélectionne une catégorie de niveau 1 -> inclut toutes ses sous-catégories
    component.selectCategory('alimentation-boissons');
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['t3', 't2']);

    // Sélectionne une sous-catégorie niveau 2 -> filtre uniquement celle-ci
    component.selectCategory('alimentation-restaurants');
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['t2']);
  });

  it('allows searching "Amazon" or "pharmacie", selecting multiple IBANs, and creating a batch of rules toward a category', async () => {
    const { fixture, component, addRulesBatchAndRecategorize } = setup([
      {
        id: 'ph1',
        date: '2026-11-10',
        amount: -19.5,
        currency: 'EUR',
        counterpartyIban: 'BE11 1111 1111 1111',
        counterpartyName: 'PHARMACIE SAINT JEAN',
        details: 'Virement pharmacie',
        categoryId: UNCATEGORIZED_ID,
      },
      {
        id: 'ph2',
        date: '2026-11-12',
        amount: -32.0,
        currency: 'EUR',
        counterpartyIban: 'BE22 2222 2222 2222',
        counterpartyName: 'PHARMACIE DU NORD',
        details: 'Virement pharmacie nord',
        categoryId: UNCATEGORIZED_ID,
      },
      {
        id: 'amz1',
        date: '2026-11-15',
        amount: -59.99,
        currency: 'EUR',
        counterpartyName: 'AMAZON EU SARL',
        details: 'Paiement Visa Debit Amazon',
        categoryId: UNCATEGORIZED_ID,
      },
    ]);

    // 1. Recherche "pharmacie" dans "Sans catégorie"
    component.onSearchChange('pharmacie');
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['ph2', 'ph1']);

    // 2. Tout sélectionner puis ouvrir la modale de création de jeu de règles
    component.toggleSelectAllFiltered();
    expect(component.selectedIds().size).toBe(2);
    expect(component.selectionSummary().ibanCount).toBe(2);

    component.openRuleModal();
    fixture.detectChanges();
    expect(component.isRuleModalOpen()).toBe(true);

    const ruleModal = fixture.debugElement.query(By.directive(RuleBuilderModalComponent))
      .componentInstance as RuleBuilderModalComponent;
    expect(ruleModal.ruleDrafts().length).toBe(2);
    expect(ruleModal.ruleDrafts().every((d) => d.ruleType === 'iban')).toBe(true);

    // 3. Choisit "Pharmacie" et valide le lot -> 2 règles IBAN créées atomiquement
    ruleModal.modalCategoryId = 'sante-pharmacie';
    ruleModal.submit();
    await fixture.whenStable();

    expect(addRulesBatchAndRecategorize).toHaveBeenCalledTimes(1);
    const [entries] = addRulesBatchAndRecategorize.mock.calls[0];
    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e.pattern).sort()).toEqual(['BE11111111111111', 'BE22222222222222']);
    expect(entries.every((e) => e.ruleType === 'iban' && e.categoryId === 'sante-pharmacie')).toBe(
      true,
    );
    expect(component.isRuleModalOpen()).toBe(false);
    expect(component.selectedIds().size).toBe(0);
  });

  it('pre-fills "Single keyword rule" mode with the search text (e.g. Amazon)', async () => {
    const { fixture, component, addRulesBatchAndRecategorize } = setup([
      {
        id: 'amz1',
        date: '2026-11-15',
        amount: -59.99,
        currency: 'EUR',
        counterpartyName: 'AMZN MKTP FR*123',
        details: 'Paiement Visa Debit Amazon',
        categoryId: UNCATEGORIZED_ID,
      },
      {
        id: 'amz2',
        date: '2026-11-18',
        amount: -14.99,
        currency: 'EUR',
        counterpartyName: 'AMAZON PRIME',
        details: 'Abonnement Amazon Prime',
        categoryId: UNCATEGORIZED_ID,
      },
    ]);

    component.onSearchChange('Amazon');
    expect(component.filteredTransactions().length).toBe(2);

    component.toggleSelectAllFiltered();
    component.openRuleModal();
    fixture.detectChanges();

    const ruleModal = fixture.debugElement.query(By.directive(RuleBuilderModalComponent))
      .componentInstance as RuleBuilderModalComponent;
    ruleModal.ruleBuilderMode.set('single_keyword');

    expect(ruleModal.singleKwPattern).toBe('Amazon');
    expect(ruleModal.singleKwMerchant).toBe('Amazon');
    expect(ruleModal.singleKeywordMatchStats().totalMatches).toBe(2);

    ruleModal.modalCategoryId = 'loisirs-shopping-achats';
    ruleModal.submit();
    await fixture.whenStable();

    expect(addRulesBatchAndRecategorize).toHaveBeenCalledWith(
      [
        {
          ruleType: 'keyword',
          pattern: 'Amazon',
          isRegex: false,
          merchant: 'Amazon',
          categoryId: 'loisirs-shopping-achats',
        },
      ],
      { clearManualOverrideIds: [] },
    );
  });

  it('allows editing a category and adding a subcategory from the "..." menu', async () => {
    const { fixture, component, updateRulesAndRecategorize } = setup([]);
    const sante = component.state.categoryMap().get('sante')!;
    expect(sante).toBeTruthy();

    const sidebar = fixture.debugElement.query(By.directive(CategorySidebarComponent))
      .componentInstance as CategorySidebarComponent;

    // 1. Ouvre le menu "..." puis ajoute une sous-catégorie sous "Santé"
    sidebar.toggleCategoryMenu(sante, new MouseEvent('click'));
    expect(sidebar.openCategoryMenu()?.category.id).toBe('sante');

    sidebar.onAddSubcategory(sante);
    fixture.detectChanges();
    expect(sidebar.openCategoryMenu()).toBeNull();
    expect(component.isCategoryModalOpen()).toBe(true);

    let catModal = fixture.debugElement.query(By.directive(CategoryFormModalComponent))
      .componentInstance as CategoryFormModalComponent;
    expect(catModal.parentId).toBe('sante');
    expect(catModal.color).toBe(sante.color);

    catModal.name = 'Dentiste';
    catModal.submit();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(updateRulesAndRecategorize).toHaveBeenCalledTimes(1);
    expect(component.isCategoryModalOpen()).toBe(false);
    const createdSub = component.state.rules().categories.find((c) => c.name === 'Dentiste');
    expect(createdSub).toBeTruthy();
    expect(createdSub?.parentId).toBe('sante');

    // 2. Modifie la sous-catégorie fraîchement créée (nom + couleur)
    sidebar.onEditCategory(createdSub!);
    fixture.detectChanges();

    catModal = fixture.debugElement.query(By.directive(CategoryFormModalComponent))
      .componentInstance as CategoryFormModalComponent;
    expect(catModal.editingCategory()?.id).toBe(createdSub!.id);
    catModal.name = 'Dentiste & Orthodontie';
    catModal.color = '#10b981';
    catModal.submit();
    await fixture.whenStable();

    expect(updateRulesAndRecategorize).toHaveBeenCalledTimes(2);
    const updatedSub = component.state.categoryMap().get(createdSub!.id);
    expect(updatedSub?.name).toBe('Dentiste & Orthodontie');
    expect(updatedSub?.color).toBe('#10b981');
    expect(updatedSub?.parentId).toBe('sante');
  });

  it('allows a subcategory to host nested subcategories, aggregates totals, and prevents cycles', async () => {
    const { fixture, component } = setup([
      {
        id: 't_fast',
        date: '2026-11-20',
        amount: -18,
        currency: 'EUR',
        counterpartyName: 'BURGER HOUSE',
        details: 'Fast-food',
        categoryId: 'alimentation-restaurants-fast-food',
      },
    ]);

    const resto = component.state.categoryMap().get('alimentation-restaurants')!;
    expect(resto.parentId).toBe('alimentation-boissons');

    // 1. Ajoute une sous-sous-catégorie "Fast-food" sous la sous-catégorie "Restaurants"
    component.openAddSubcategoryModal(resto);
    fixture.detectChanges();

    let catModal = fixture.debugElement.query(By.directive(CategoryFormModalComponent))
      .componentInstance as CategoryFormModalComponent;
    expect(catModal.parentId).toBe('alimentation-restaurants');
    catModal.name = 'Fast-food';
    catModal.submit();
    await fixture.whenStable();
    fixture.detectChanges();

    const fastFood = component.state.categoryMap().get('alimentation-restaurants-fast-food');
    expect(fastFood).toBeTruthy();
    expect(fastFood?.parentId).toBe('alimentation-restaurants');

    // 2. Les totaux remontent récursivement jusqu'à "Restaurants" et "Alimentation et boissons"
    const alimStat = component
      .categoryTreeStats()
      .find((n) => n.category.id === 'alimentation-boissons');
    expect(alimStat?.count).toBe(1);
    expect(alimStat?.net).toBe(-18);

    const restoStat = alimStat?.children.find((n) => n.category.id === 'alimentation-restaurants');
    expect(restoStat?.count).toBe(1);
    expect(restoStat?.children.map((n) => n.category.id)).toEqual([
      'alimentation-restaurants-fast-food',
    ]);

    // 3. Sélectionner "Alimentation et boissons" ou "Restaurants" affiche la transaction de niveau 3
    component.selectCategory('alimentation-boissons');
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['t_fast']);
    component.selectCategory('alimentation-restaurants');
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['t_fast']);

    // 4. Éditer "Restaurants" exclut "Restaurants" et "Fast-food" des parents possibles (anti-cycle)
    component.openEditCategoryModal(resto);
    fixture.detectChanges();
    catModal = fixture.debugElement.query(By.directive(CategoryFormModalComponent))
      .componentInstance as CategoryFormModalComponent;
    const parentIds = catModal.availableParents().map((o) => o.category.id);
    expect(parentIds).not.toContain('alimentation-restaurants');
    expect(parentIds).not.toContain('alimentation-restaurants-fast-food');
    expect(parentIds).toContain('alimentation-boissons');
    expect(parentIds).toContain('sante');
  });

  it('allows grouping multiple IBANs into a new group and adding another IBAN to that group via the modal', async () => {
    const { fixture, component, assignIbansToGroup } = setup([
      {
        id: 'r1',
        date: '2026-09-10',
        amount: -42,
        currency: 'EUR',
        counterpartyIban: 'BE11 1111 1111 1111',
        counterpartyName: 'PIZZERIA MARIO OLD',
        details: 'Restaurant',
        categoryId: 'alimentation-restaurants',
      },
      {
        id: 'r2',
        date: '2026-10-12',
        amount: -58,
        currency: 'EUR',
        counterpartyIban: 'BE22 2222 2222 2222',
        counterpartyName: 'PIZZERIA MARIO NEW',
        details: 'Restaurant',
        categoryId: 'alimentation-restaurants',
      },
      {
        id: 'r3',
        date: '2026-11-15',
        amount: -35,
        currency: 'EUR',
        counterpartyIban: 'BE33 3333 3333 3333',
        counterpartyName: 'MARIO SARL',
        details: 'Restaurant 3e IBAN',
        categoryId: 'alimentation-restaurants',
      },
    ]);

    component.selectCategory('alimentation-restaurants');
    component.toggleSingleTx('r1');
    component.toggleSingleTx('r2');

    // 1. Ouvre la popup de regroupement et crée un nouveau groupe "Pizzeria Mario"
    component.openIbanGroupModal();
    fixture.detectChanges();
    expect(component.isIbanGroupModalOpen()).toBe(true);

    let ibanModal = fixture.debugElement.query(By.directive(IbanGroupModalComponent))
      .componentInstance as IbanGroupModalComponent;
    expect(ibanModal.mode()).toBe('new');
    expect(
      ibanModal
        .preview()
        .map((p) => p.iban)
        .sort(),
    ).toEqual(['BE11111111111111', 'BE22222222222222']);

    ibanModal.newGroupName.set('Pizzeria Mario');
    ibanModal.submit();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(assignIbansToGroup).toHaveBeenCalledWith({
      ibans: ['BE11111111111111', 'BE22222222222222'],
      newGroupName: 'Pizzeria Mario',
    });
    expect(component.isIbanGroupModalOpen()).toBe(false);
    expect(component.selectedIds().size).toBe(0);

    // En vue groupée, r1 et r2 sont consolidées en un seul groupe de -100 €
    const groupedAfterFirst = component.groupedTransactions();
    const marioGroup = groupedAfterFirst.find((g) => g.groupType === 'iban_group');
    expect(marioGroup?.displayLabel).toBe('Pizzeria Mario');
    expect(marioGroup?.count).toBe(2);
    expect(marioGroup?.totalSignedAmount).toBe(-100);

    // 2. Ajoute le 3e IBAN (r3) au groupe existant "Pizzeria Mario"
    component.toggleSingleTx('r3');
    component.openIbanGroupModal();
    fixture.detectChanges();
    expect(component.isIbanGroupModalOpen()).toBe(true);

    ibanModal = fixture.debugElement.query(By.directive(IbanGroupModalComponent))
      .componentInstance as IbanGroupModalComponent;
    const existingGrpId = component.state.ibanGroups()[0].id;
    ibanModal.selectExistingGroup(existingGrpId);
    expect(ibanModal.mode()).toBe('existing');

    ibanModal.submit();
    await fixture.whenStable();

    expect(assignIbansToGroup).toHaveBeenLastCalledWith({
      ibans: ['BE33333333333333'],
      groupId: existingGrpId,
    });

    // Recherche par nom du groupe -> retrouve les 3 transactions (-135 €)
    component.onSearchChange('Pizzeria Mario');
    expect(component.filteredTransactions().length).toBe(3);
    expect(component.filteredSummary().outflows).toBe(135);
  });

  it('opens the full transaction detail modal from the Transactions screen', () => {
    const tx: Transaction = {
      id: 'tx_detail_1',
      sequenceNumber: '2026-0142',
      date: '2026-11-20',
      amount: -64.5,
      currency: 'EUR',
      accountIban: 'BE75001744947851',
      counterpartyIban: 'BE11111111111111',
      counterpartyName: 'LE BISTRO SRL',
      merchantName: 'Le Bistro',
      communication: 'Table 4 anniversaire',
      details: 'VIREMENT EN EUROS COMMUNICATION : TABLE 4 ANNIVERSAIRE REFERENCE BANQUE : 9999',
      categoryId: 'alimentation-restaurants',
      sourceFileId: 'drive_file_123',
    };

    const { fixture, component } = setup([tx]);
    component.selectCategory('alimentation-restaurants');
    fixture.detectChanges();

    component.openTransactionDetail(tx);
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Le Bistro');
    expect(text).toContain('LE BISTRO SRL');
    expect(text).toContain('BE11 1111 1111 1111');
    expect(text).toContain('BE75 0017 4494 7851');
    expect(text).toContain('Table 4 anniversaire');
    expect(text).toContain('REFERENCE BANQUE : 9999');
    expect(text).toContain('2026-0142');
    expect(text).toContain('drive_file_123');
    expect(text).toContain('tx_detail_1');

    component.closeTransactionDetail();
    fixture.detectChanges();
    expect(component.detailTransaction()).toBeNull();
  });

  it('always displays inter-account transactions and filters by account, tag, amounts, period, inter-account, and sequence', () => {
    const fileTags: FileTag[] = [
      { id: 'tag_commun', name: 'Compte commun', color: '#10b981' },
      { id: 'tag_perso', name: 'Compte perso', color: '#3b82f6' },
    ];

    const { component } = setup(
      [
        {
          id: 'tx_1',
          sequenceNumber: '2026-0101',
          date: '2026-10-05',
          amount: -45,
          currency: 'EUR',
          accountIban: 'BE10 0000 0000 0001',
          counterpartyName: 'DELHAIZE',
          details: 'Courses octobre',
          categoryId: 'alimentation-courses',
        },
        {
          id: 'tx_2',
          sequenceNumber: '2026-0202',
          date: '2026-11-12',
          amount: -180,
          currency: 'EUR',
          accountIban: 'BE20 0000 0000 0002',
          counterpartyName: 'RESTAURANT ETOILE',
          details: 'Dîner anniversaire',
          categoryId: 'alimentation-restaurants',
        },
        {
          id: 'tx_3',
          sequenceNumber: '2026-0303',
          date: '2026-11-20',
          amount: 2500,
          currency: 'EUR',
          counterpartyName: 'EMPLOYEUR SA',
          details: 'Salaire novembre',
          categoryId: 'revenus-salaire',
        },
        {
          id: 'tx_interaccount',
          sequenceNumber: '2026-0404',
          date: '2026-11-22',
          amount: -500,
          currency: 'EUR',
          accountIban: 'BE10 0000 0000 0001',
          counterpartyIban: 'BE20 0000 0000 0002',
          counterpartyName: 'MON COMPTE EPARGNE',
          details: 'Virement intercompte épargne',
          ignoredTransfer: true,
        },
      ],
      {
        fileTags,
        txTagById: {
          tx_1: 'tag_commun',
          tx_2: 'tag_perso',
          tx_interaccount: 'tag_commun',
        },
      },
    );

    // Par défaut : aucune non-catégorisée active -> 'all', toutes les transactions visibles y compris intercompte
    expect(component.selectedCategory()).toBe('all');
    expect(component.filteredTransactions().map((t) => t.id)).toEqual([
      'tx_interaccount',
      'tx_3',
      'tx_2',
      'tx_1',
    ]);
    expect(component.interAccountStats().count).toBe(1);

    // 1. Filtre par compte bancaire (pastilles)
    expect(component.accountSummaryPills().map((p) => p.key)).toContain('BE10 0000 0000 0001');
    expect(component.accountSummaryPills().map((p) => p.key)).toContain('__missing__');
    component.toggleAccountFilter('BE10 0000 0000 0001');
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['tx_interaccount', 'tx_1']);
    expect(component.activeAdvancedFilterCount()).toBe(1);

    // L'arborescence des catégories reflète le sous-ensemble filtré (hors intercompte)
    const alimStat = component
      .categoryTreeStats()
      .find((n) => n.category.id === 'alimentation-boissons');
    expect(alimStat?.count).toBe(1);
    expect(alimStat?.net).toBe(-45);

    component.toggleAccountFilter('BE10 0000 0000 0001');
    expect(component.selectedAccountIban()).toBe('all');

    // 2. Filtre par tag fichier ("Sans tag" puis tag spécifique)
    component.onFileTagFilterChange('untagged');
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['tx_3']);
    component.onFileTagFilterChange('tag_perso');
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['tx_2']);
    component.onFileTagFilterChange('all');

    // 3. Filtre par plage de montants
    component.onMinAmountChange(-100);
    component.onMaxAmountChange(0);
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['tx_1']);
    component.onMinAmountChange(null);
    component.onMaxAmountChange(null);

    // 4. Filtre par période (dateFrom / dateTo)
    component.onDateFromChange('2026-11-01');
    component.onDateToChange('2026-11-15');
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['tx_2']);
    component.onDateFromChange(null);
    component.onDateToChange(null);

    // 5. Recherche par numéro de séquence et par IBAN de compte sans espaces
    component.onSearchChange('2026-0303');
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['tx_3']);
    component.onSearchChange('BE20000000000002');
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['tx_interaccount', 'tx_2']);
    component.clearSearch();

    // 6. Raccourci latéral "Intercomptes"
    component.selectCategory(INTERACCOUNT_CATEGORY_ID);
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['tx_interaccount']);

    // Retour à "Toutes les catégories" et réinitialisation complète
    component.selectCategory('all');
    component.resetAllFilters();
    expect(component.activeAdvancedFilterCount()).toBe(0);
    expect(component.filteredTransactions().map((t) => t.id)).toEqual([
      'tx_interaccount',
      'tx_3',
      'tx_2',
      'tx_1',
    ]);
  });

  it('initializes advanced filters and inter-account category from URL query params (category, from, to)', () => {
    const { component } = setup(
      [
        {
          id: 'tx_oct',
          date: '2026-10-10',
          amount: -25,
          currency: 'EUR',
          counterpartyName: 'BOULANGERIE',
          details: 'Pain',
          categoryId: UNCATEGORIZED_ID,
        },
        {
          id: 'tx_ic_nov',
          date: '2026-11-10',
          amount: -300,
          currency: 'EUR',
          counterpartyName: 'EPARGNE',
          details: 'Virement épargne',
          ignoredTransfer: true,
        },
      ],
      {
        queryParams: {
          category: INTERACCOUNT_CATEGORY_ID,
          from: '2026-11-01',
          to: '2026-11-30',
        },
      },
    );

    expect(component.selectedCategory()).toBe(INTERACCOUNT_CATEGORY_ID);
    expect(component.dateFrom()).toBe('2026-11-01');
    expect(component.dateTo()).toBe('2026-11-30');
    expect(component.filtersExpanded()).toBe(true);
    expect(component.filteredTransactions().map((t) => t.id)).toEqual(['tx_ic_nov']);
  });

  it('allows creating IBAN and keyword inter-account rules from the rule builder modal', async () => {
    const { fixture, component, addInterAccountRulesBatch, addRulesBatchAndRecategorize } = setup([
      {
        id: 'ic_iban_1',
        date: '2026-11-10',
        amount: -250,
        currency: 'EUR',
        counterpartyIban: 'BE99 1111 2222 3333',
        counterpartyName: 'MON COMPTE EPARGNE',
        details: 'Virement vers épargne',
        categoryId: UNCATEGORIZED_ID,
      },
      {
        id: 'ic_kw_1',
        date: '2026-11-12',
        amount: -100,
        currency: 'EUR',
        counterpartyName: 'RETRAIT BANCONTACT',
        details: 'Retrait espèces guichet',
        categoryId: UNCATEGORIZED_ID,
      },
    ]);

    // 1. Mode lot (IBAN + mot-clé) vers les règles intercompte
    component.toggleSelectAllFiltered();
    component.openRuleModal();
    fixture.detectChanges();

    let ruleModal = fixture.debugElement.query(By.directive(RuleBuilderModalComponent))
      .componentInstance as RuleBuilderModalComponent;
    expect(ruleModal.ruleTargetAction()).toBe('categorize');
    expect(ruleModal.canSubmit()).toBe(false);

    ruleModal.ruleTargetAction.set('interaccount');
    expect(ruleModal.canSubmit()).toBe(true);

    ruleModal.submit();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(addRulesBatchAndRecategorize).not.toHaveBeenCalled();
    expect(addInterAccountRulesBatch).toHaveBeenCalledTimes(1);
    const [batchRules] = addInterAccountRulesBatch.mock.calls[0];
    expect(batchRules).toHaveLength(2);
    expect(batchRules).toContainEqual(
      expect.objectContaining({
        destination: 'BE99111122223333',
        bidirectional: true,
        enabled: true,
      }),
    );
    expect(batchRules).toContainEqual(
      expect.objectContaining({
        keyword: 'RETRAIT BANCONTACT',
        isRegex: false,
        enabled: true,
      }),
    );
    expect(component.isRuleModalOpen()).toBe(false);

    // 2. Mode "1 seule règle mot-clé" vers intercompte
    component.openRuleModalForTransactions([component.filteredTransactions()[0]]);
    fixture.detectChanges();

    ruleModal = fixture.debugElement.query(By.directive(RuleBuilderModalComponent))
      .componentInstance as RuleBuilderModalComponent;
    ruleModal.ruleTargetAction.set('interaccount');
    ruleModal.ruleBuilderMode.set('single_keyword');
    ruleModal.singleKwPattern = 'épargne';
    ruleModal.singleKwMerchant = 'Transferts épargne';

    ruleModal.submit();
    await fixture.whenStable();

    expect(addInterAccountRulesBatch).toHaveBeenCalledTimes(2);
    expect(addInterAccountRulesBatch).toHaveBeenLastCalledWith([
      {
        label: 'Transferts épargne',
        keyword: 'épargne',
        isRegex: false,
        enabled: true,
      },
    ]);
  });

  it('highlights transactions in red in both list and grouped views when their background save failed', () => {
    const { fixture, component, failedTransactionIds } = setup([
      {
        id: 'tx_fail',
        date: '2026-12-05',
        amount: -25,
        currency: 'EUR',
        counterpartyIban: 'BE11111111111111',
        counterpartyName: 'BOULANGERIE',
        details: 'Pain',
        categoryId: UNCATEGORIZED_ID,
      },
      {
        id: 'tx_ok',
        date: '2026-12-04',
        amount: -15,
        currency: 'EUR',
        counterpartyIban: 'BE22222222222222',
        counterpartyName: 'LIBRAIRIE',
        details: 'Journal',
        categoryId: UNCATEGORIZED_ID,
      },
    ]);

    failedTransactionIds.set(new Set(['tx_fail']));
    fixture.detectChanges();

    // List view: only tx_fail row is marked failed with red background
    const failedRows = fixture.nativeElement.querySelectorAll('[data-save-failed="true"]');
    expect(failedRows.length).toBe(1);
    expect(failedRows[0].className).toContain('bg-rose-100');
    expect(failedRows[0].textContent).toContain('BOULANGERIE');
    expect(failedRows[0].textContent).toContain('Save failed');

    // Grouped view: group card containing tx_fail is highlighted in red
    component.viewMode.set('grouped');
    fixture.detectChanges();

    const failedCards = fixture.nativeElement.querySelectorAll('article[data-save-failed="true"]');
    expect(failedCards.length).toBe(1);
    expect(failedCards[0].className).toContain('bg-rose-50');
    expect(failedCards[0].textContent).toContain('Save failed');
  });
});
