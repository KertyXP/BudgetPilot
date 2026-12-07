import {
  buildIbanGroupMap,
  createDefaultRulesConfig,
  deleteCategoryFromConfig,
  formatIban,
  normalizeIfIban,
  normalizeRulesConfig,
  upsertCategoryInConfig,
} from './index';

describe('rules-config & text utilities', () => {
  it('formats and normalizes IBAN strings consistently', () => {
    expect(formatIban('be68 5390 0754 7034')).toBe('BE68 5390 0754 7034');
    expect(normalizeIfIban('be68 5390 0754 7034')).toBe('BE68539007547034');
    expect(normalizeIfIban('  Savings Account  ')).toBe('Savings Account');
  });

  it('normalizes partial rules config while preserving fallback tags when requested', () => {
    const existing = createDefaultRulesConfig();
    existing.fileTags = [{ id: 't1', name: 'Joint', color: '#10b981' }];
    existing.importedFileTags = { file1: 't1' };

    const normalized = normalizeRulesConfig(
      {
        categories: [{ id: 'food', name: 'Food', color: '' }],
        ibanGroups: [
          { id: 'g1', name: '  Bakery  ', ibans: ['be11 1111', 'BE111111', ''] },
          { id: 'empty', name: 'Empty', ibans: [] },
        ],
      },
      { requireCategories: true, preserveTagsFrom: existing },
    );

    expect(normalized.categories).toEqual([{ id: 'food', name: 'Food', color: '#94a3b8' }]);
    expect(normalized.ibanGroups).toEqual([{ id: 'g1', name: 'Bakery', ibans: ['BE111111'] }]);
    expect(normalized.fileTags).toEqual(existing.fileTags);
    expect(normalized.importedFileTags).toEqual({ file1: 't1' });
  });

  it('throws when requireCategories is true and categories array is missing', () => {
    expect(() => normalizeRulesConfig({}, { requireCategories: true })).toThrow();
  });

  it('upserts categories and prevents assigning a descendant as parent', () => {
    const config = createDefaultRulesConfig();
    const created = upsertCategoryInConfig(config, {
      editingCategoryId: null,
      name: 'Coffee Shops',
      parentId: 'alimentation-boissons',
      color: '#f97316',
      isInternalTransfer: false,
    });

    const newCat = created.categories.find((c) => c.name === 'Coffee Shops');
    expect(newCat?.id).toBe('alimentation-boissons-coffee-shops');
    expect(newCat?.parentId).toBe('alimentation-boissons');

    // Attempting to reparent a parent under its own child drops parentId cleanly
    const cycleAttempt = upsertCategoryInConfig(created, {
      editingCategoryId: 'alimentation-boissons',
      name: 'Food & Drinks',
      parentId: newCat!.id,
      color: '#f59e0b',
      isInternalTransfer: false,
    });
    const root = cycleAttempt.categories.find((c) => c.id === 'alimentation-boissons');
    expect(root?.parentId).toBeUndefined();
  });

  it('deletes a category, its descendants, and cascades removal to rules', () => {
    const config = createDefaultRulesConfig();
    config.ibanRules['BE11111111111111'] = {
      merchant: 'Delhaize',
      categoryId: 'alimentation-courses',
    };
    config.ibanRules['BE22222222222222'] = {
      merchant: 'Landlord',
      categoryId: 'frais-fixes-credit-habitation',
    };
    config.keywordRules.push(
      {
        id: 'kw1',
        pattern: 'RESTO',
        isRegex: false,
        merchant: 'Resto',
        categoryId: 'alimentation-restaurants',
      },
      {
        id: 'kw2',
        pattern: 'SNCB',
        isRegex: false,
        merchant: 'SNCB',
        categoryId: 'transports-commun',
      },
    );

    const { updatedRules, removedIds } = deleteCategoryFromConfig(config, 'alimentation-boissons');

    expect(removedIds.has('alimentation-boissons')).toBe(true);
    expect(removedIds.has('alimentation-courses')).toBe(true);
    expect(removedIds.has('alimentation-restaurants')).toBe(true);
    expect(updatedRules.ibanRules['BE11111111111111']).toBeUndefined();
    expect(updatedRules.ibanRules['BE22222222222222']).toBeDefined();
    expect(updatedRules.keywordRules.map((r) => r.id)).toEqual(['kw2']);
  });

  it('indexes IBAN groups by normalized IBAN', () => {
    const map = buildIbanGroupMap([
      { id: 'g1', name: 'Mario', ibans: ['be11 2222', 'BE33 4444'] },
    ]);
    expect(map.get('BE112222')?.name).toBe('Mario');
    expect(map.get('BE334444')?.name).toBe('Mario');
  });
});
