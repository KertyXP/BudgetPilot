import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { BudgetStateService } from '../../core/services/budget-state.service';
import {
  BatchRuleEntry,
  CategorizationEngineService,
} from '../../core/services/categorization-engine.service';
import { ToastService } from '../../core/services/toast.service';
import {
  Category,
  RulesConfig,
  Transaction,
  UNCATEGORIZED_ID,
  buildCategoryTree,
  createDefaultRulesConfig,
  flattenCategoryTree,
  getCategoryEffectiveColor,
  getCategoryFullLabel,
} from '../../models';
import { CategoriesComponent } from './categories.component';

describe('CategoriesComponent', () => {
  function setup(initialTransactions: Transaction[]) {
    const rules = signal<RulesConfig>(createDefaultRulesConfig());
    const transactions = signal<Transaction[]>(initialTransactions);

    const categoryMap = computed(() => {
      const map = new Map<string, Category>();
      for (const c of rules().categories) map.set(c.id, c);
      return map;
    });

    const engine = new CategorizationEngineService();
    const uncategorizedTransactions = computed(() => {
      const validIds = new Set(rules().categories.map((c) => c.id));
      return transactions().filter((tx) => engine.isUncategorized(tx, validIds));
    });

    const addRulesBatchAndRecategorize = vi.fn(
      async (_entries: BatchRuleEntry[], _options?: { clearManualOverrideIds?: string[] }) => true,
    );
    const updateRulesAndRecategorize = vi.fn(async (nextRules: RulesConfig) => {
      rules.set(nextRules);
      return true;
    });
    const setManualCategoryOverrideBatch = vi.fn(async () => true);
    const setManualCategoryOverride = vi.fn(async () => true);
    const addIgnoredTransferRule = vi.fn(async () => true);

    const categoryTree = computed(() => buildCategoryTree(rules().categories));
    const mockState = {
      rules: rules.asReadonly(),
      transactions: transactions.asReadonly(),
      activeTransactions: transactions.asReadonly(),
      uncategorizedTransactions,
      uncategorizedCount: computed(() => uncategorizedTransactions().length),
      ignoredCount: signal(0).asReadonly(),
      categorizationRate: computed(() => {
        const total = transactions().length;
        if (total === 0) return 100;
        return Math.round(((total - uncategorizedTransactions().length) / total) * 1000) / 10;
      }),
      isSaving: signal(false).asReadonly(),
      categoryMap,
      categoryTree,
      flatCategoryOptions: computed(() => flattenCategoryTree(categoryTree())),
      level1Categories: computed(() => categoryTree().map((node) => node.category)),
      getTransactionFileTag: () => null,
      getCategoryFullLabel: (id?: string, fallback = 'Non catégorisé') =>
        getCategoryFullLabel(id, categoryMap(), fallback),
      getCategoryColor: (id?: string, fallback = '#94a3b8') =>
        getCategoryEffectiveColor(id, categoryMap(), fallback),
      addRulesBatchAndRecategorize,
      updateRulesAndRecategorize,
      setManualCategoryOverrideBatch,
      setManualCategoryOverride,
      addIgnoredTransferRule,
      generateId: (prefix = 'id') => `${prefix}_test`,
    };

    TestBed.configureTestingModule({
      imports: [CategoriesComponent],
      providers: [
        provideRouter([]),
        { provide: BudgetStateService, useValue: mockState },
        { provide: ToastService, useValue: { error: vi.fn(), success: vi.fn(), info: vi.fn() } },
      ],
    });

    const fixture = TestBed.createComponent(CategoriesComponent);
    fixture.detectChanges();
    return {
      fixture,
      component: fixture.componentInstance,
      addRulesBatchAndRecategorize,
      updateRulesAndRecategorize,
      setManualCategoryOverrideBatch,
    };
  }

  it('sélectionne "Sans catégorie" par défaut si des opérations sont non catégorisées et filtre par catégorie', () => {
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

  it('permet de rechercher "Amazon" ou "pharmacie", cocher plusieurs IBAN et créer un lot de règles vers une catégorie', async () => {
    const { component, addRulesBatchAndRecategorize } = setup([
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
    expect(component.isRuleModalOpen()).toBe(true);
    expect(component.ruleDrafts().length).toBe(2);
    expect(component.ruleDrafts().every((d) => d.ruleType === 'iban')).toBe(true);

    // 3. Choisit "Pharmacie" et valide le lot -> 2 règles IBAN créées atomiquement
    component.modalCategoryId = 'sante-pharmacie';
    await component.submitRuleModal();

    expect(addRulesBatchAndRecategorize).toHaveBeenCalledTimes(1);
    const [entries] = addRulesBatchAndRecategorize.mock.calls[0];
    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e.pattern).sort()).toEqual([
      'BE11111111111111',
      'BE22222222222222',
    ]);
    expect(entries.every((e) => e.ruleType === 'iban' && e.categoryId === 'sante-pharmacie')).toBe(
      true,
    );
    expect(component.isRuleModalOpen()).toBe(false);
    expect(component.selectedIds().size).toBe(0);
  });

  it('pré-remplit le mode "1 seule règle mot-clé" avec le texte recherché (ex. Amazon)', async () => {
    const { component, addRulesBatchAndRecategorize } = setup([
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
    component.ruleBuilderMode.set('single_keyword');

    expect(component.singleKwPattern).toBe('Amazon');
    expect(component.singleKwMerchant).toBe('Amazon');
    expect(component.singleKeywordMatchStats().totalMatches).toBe(2);

    component.modalCategoryId = 'loisirs-shopping-achats';
    await component.submitRuleModal();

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

  it('permet de modifier une catégorie et d’ajouter une sous-catégorie depuis le menu "..."', async () => {
    const { component, updateRulesAndRecategorize } = setup([]);
    const sante = component.state.categoryMap().get('sante')!;
    expect(sante).toBeTruthy();

    // 1. Ouvre le menu "..." puis ajoute une sous-catégorie sous "Santé"
    component.toggleCategoryMenu(sante, new MouseEvent('click'));
    expect(component.openCategoryMenu()?.category.id).toBe('sante');

    component.openAddSubcategoryModal(sante);
    expect(component.openCategoryMenu()).toBeNull();
    expect(component.isCategoryModalOpen()).toBe(true);
    expect(component.catFormParentId).toBe('sante');
    expect(component.catFormColor).toBe(sante.color);

    component.catFormName = 'Dentiste';
    await component.saveCategoryModal();

    expect(updateRulesAndRecategorize).toHaveBeenCalledTimes(1);
    expect(component.isCategoryModalOpen()).toBe(false);
    const createdSub = component.state.rules().categories.find((c) => c.name === 'Dentiste');
    expect(createdSub).toBeTruthy();
    expect(createdSub?.parentId).toBe('sante');

    // 2. Modifie la sous-catégorie fraîchement créée (nom + couleur)
    component.openEditCategoryModal(createdSub!);
    expect(component.editingCategoryId()).toBe(createdSub!.id);
    component.catFormName = 'Dentiste & Orthodontie';
    component.catFormColor = '#10b981';
    await component.saveCategoryModal();

    expect(updateRulesAndRecategorize).toHaveBeenCalledTimes(2);
    const updatedSub = component.state.categoryMap().get(createdSub!.id);
    expect(updatedSub?.name).toBe('Dentiste & Orthodontie');
    expect(updatedSub?.color).toBe('#10b981');
    expect(updatedSub?.parentId).toBe('sante');
  });

  it('permet à une sous-catégorie d’héberger ses propres sous-catégories, agrège les totaux et empêche les cycles', async () => {
    const { component } = setup([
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
    expect(component.catFormParentId).toBe('alimentation-restaurants');
    component.catFormName = 'Fast-food';
    await component.saveCategoryModal();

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
    const parentIds = component.availableCategoryParents().map((o) => o.category.id);
    expect(parentIds).not.toContain('alimentation-restaurants');
    expect(parentIds).not.toContain('alimentation-restaurants-fast-food');
    expect(parentIds).toContain('alimentation-boissons');
    expect(parentIds).toContain('sante');
  });
});
