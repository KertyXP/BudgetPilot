import { TestBed } from '@angular/core/testing';
import { CategorizationEngineService } from './categorization-engine.service';
import {
  RulesConfig,
  Transaction,
  UNCATEGORIZED_ID,
  buildCategoryTree,
  createDefaultRulesConfig,
  getCategoryAndDescendantIds,
  getCategoryFullLabel,
  getLevel1Category,
} from '../../models';

describe('CategorizationEngineService', () => {
  let service: CategorizationEngineService;
  let rules: RulesConfig;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(CategorizationEngineService);
    rules = {
      ...createDefaultRulesConfig(),
      ibanRules: {
        BE68539007547034: {
          merchant: 'Propriétaire Loyer',
          categoryId: 'frais-fixes-credit-habitation',
        },
      },
      keywordRules: [
        {
          id: 'kw_1',
          pattern: 'DELHAIZE',
          isRegex: false,
          merchant: 'Delhaize',
          categoryId: 'alimentation-courses',
        },
        {
          id: 'kw_2',
          pattern: '^SNCB|NMBS',
          isRegex: true,
          merchant: 'SNCB',
          categoryId: 'transports-commun',
        },
      ],
    };
  });

  it('respecte l’ordre de priorité : manualOverride > IBAN > mots-clés/regex > non catégorisé', () => {
    const manualTx: Transaction = {
      id: '1',
      date: '2026-03-01',
      amount: -50,
      currency: 'EUR',
      counterpartyIban: 'BE68539007547034',
      counterpartyName: 'DELHAIZE',
      details: 'Achat exceptionnel',
      categoryId: 'loisirs-shopping-achats',
      manualOverride: true,
    };
    expect(service.categorizeTransaction(manualTx, rules).categoryId).toBe(
      'loisirs-shopping-achats',
    );

    const ibanTx: Transaction = {
      id: '2',
      date: '2026-03-02',
      amount: -950,
      currency: 'EUR',
      counterpartyIban: 'BE68 5390 0754 7034',
      counterpartyName: 'DUPONT IMMO',
      details: 'Loyer mars',
    };
    const resIban = service.categorizeTransaction(ibanTx, rules);
    expect(resIban.categoryId).toBe('frais-fixes-credit-habitation');
    expect(resIban.merchantName).toBe('Propriétaire Loyer');

    const kwTx: Transaction = {
      id: '3',
      date: '2026-03-03',
      amount: -64.2,
      currency: 'EUR',
      counterpartyName: 'AD DELHAIZE IXELLES',
      details: 'Paiement carte',
    };
    const resKw = service.categorizeTransaction(kwTx, rules);
    expect(resKw.categoryId).toBe('alimentation-courses');
    expect(resKw.merchantName).toBe('Delhaize');

    const regexTx: Transaction = {
      id: '4',
      date: '2026-03-04',
      amount: -14.8,
      currency: 'EUR',
      counterpartyName: 'NMBS BRUXELLES',
      details: 'Ticket train',
    };
    expect(service.categorizeTransaction(regexTx, rules).categoryId).toBe('transports-commun');

    const unknownTx: Transaction = {
      id: '5',
      date: '2026-03-05',
      amount: -19.99,
      currency: 'EUR',
      counterpartyName: 'MYSTERY SHOP',
      details: 'Achat divers',
    };
    expect(service.categorizeTransaction(unknownTx, rules).categoryId).toBe(UNCATEGORIZED_ID);
  });

  it('regroupe les transactions non catégorisées pour Pareto et trie par montant absolu décroissant', () => {
    const txs: Transaction[] = [
      {
        id: 'a',
        date: '2026-03-01',
        amount: -20,
        currency: 'EUR',
        counterpartyName: 'CAFE DU COIN',
        details: 'Carte',
        categoryId: UNCATEGORIZED_ID,
      },
      {
        id: 'b',
        date: '2026-03-02',
        amount: -400,
        currency: 'EUR',
        counterpartyIban: 'BE11111111111111',
        counterpartyName: 'ENGIE ELECTRABEL',
        details: 'Acompte gaz',
        categoryId: UNCATEGORIZED_ID,
      },
      {
        id: 'c',
        date: '2026-03-10',
        amount: -400,
        currency: 'EUR',
        counterpartyIban: 'BE11 1111 1111 1111',
        counterpartyName: 'ENGIE ELECTRABEL',
        details: 'Acompte électricité',
        categoryId: UNCATEGORIZED_ID,
      },
    ];

    const groups = service.buildParetoGroups(txs, rules);
    expect(groups.length).toBe(2);
    expect(groups[0].groupType).toBe('iban');
    expect(groups[0].iban).toBe('BE11111111111111');
    expect(groups[0].count).toBe(2);
    expect(groups[0].totalAbsAmount).toBe(800);
    expect(groups[1].displayLabel).toBe('CAFE DU COIN');
    expect(groups[1].totalAbsAmount).toBe(20);
  });

  it('gère les catégories à 2 niveaux (arbre, parent niveau 1, chemin complet et descendants)', () => {
    const categories = rules.categories;
    const catMap = new Map(categories.map((c) => [c.id, c]));
    const tree = buildCategoryTree(categories);

    const fraisFixesNode = tree.find((n) => n.parent.id === 'frais-fixes');
    expect(fraisFixesNode).toBeDefined();
    expect(fraisFixesNode!.children.map((c) => c.name)).toEqual([
      'Crédit habitation',
      'Abonnements',
      'Assurances',
      'Énergie et eau',
      'Autre',
    ]);

    const alimNode = tree.find((n) => n.parent.id === 'alimentation-boissons');
    expect(alimNode?.children.map((c) => c.name)).toEqual([
      'Courses',
      'Café & snack',
      'Restaurants',
    ]);

    const diversNode = tree.find((n) => n.parent.id === 'divers');
    expect(diversNode?.children.length).toBe(0);

    expect(getLevel1Category('alimentation-courses', catMap)?.id).toBe('alimentation-boissons');
    expect(getCategoryFullLabel('alimentation-courses', catMap)).toBe(
      'Alimentation et boissons › Courses',
    );
    expect(getCategoryFullLabel('divers', catMap)).toBe('Divers');

    const descendants = getCategoryAndDescendantIds('frais-fixes', categories);
    expect(descendants.has('frais-fixes')).toBe(true);
    expect(descendants.has('frais-fixes-abonnements')).toBe(true);
    expect(descendants.has('alimentation-courses')).toBe(false);
  });

  it('ignore les transferts correspondant aux règles source / destination (directionnel, bidirectionnel et wildcard) et les exclut de Pareto', () => {
    rules.ignoredTransferRules = [
      {
        id: 'ign_1',
        label: 'Compte épargne',
        source: 'BE75001744947851',
        destination: 'BE99000011112222',
        bidirectional: true,
        enabled: true,
      },
      {
        id: 'ign_2',
        label: 'Sortant uniquement vers compte B',
        source: 'BE75001744947851',
        destination: 'BE88000033334444',
        bidirectional: false,
        enabled: true,
      },
      {
        id: 'ign_3',
        label: 'Règle désactivée',
        destination: 'BE77000055556666',
        bidirectional: true,
        enabled: false,
      },
    ];

    const outgoingToSavings: Transaction = {
      id: 't1',
      date: '2026-04-01',
      amount: -500,
      currency: 'EUR',
      accountIban: 'BE75001744947851',
      counterpartyIban: 'BE99000011112222',
      counterpartyName: 'MON COMPTE EPARGNE',
      details: 'Virement interne',
    };

    const incomingFromSavings: Transaction = {
      id: 't2',
      date: '2026-04-02',
      amount: 300,
      currency: 'EUR',
      accountIban: 'BE75001744947851',
      counterpartyIban: 'BE99000011112222',
      counterpartyName: 'MON COMPTE EPARGNE',
      details: 'Retour épargne',
    };

    const incomingFromB: Transaction = {
      id: 't3',
      date: '2026-04-03',
      amount: 200,
      currency: 'EUR',
      accountIban: 'BE75001744947851',
      counterpartyIban: 'BE88000033334444',
      counterpartyName: 'COMPTE B',
      details: 'Virement entrant non ignoré car règle unidirectionnelle',
    };

    const disabledRuleTx: Transaction = {
      id: 't4',
      date: '2026-04-04',
      amount: -100,
      currency: 'EUR',
      accountIban: 'BE75001744947851',
      counterpartyIban: 'BE77000055556666',
      counterpartyName: 'AUTRE',
      details: 'Test désactivé',
    };

    const categorized = service.categorizeAll(
      [outgoingToSavings, incomingFromSavings, incomingFromB, disabledRuleTx],
      rules,
    );

    expect(categorized[0].ignoredTransfer).toBe(true);
    expect(categorized[1].ignoredTransfer).toBe(true);
    expect(categorized[2].ignoredTransfer).toBe(false);
    expect(categorized[3].ignoredTransfer).toBe(false);

    // Les transferts ignorés ne sont pas comptés comme non catégorisés ni dans Pareto
    expect(service.isUncategorized(categorized[0])).toBe(false);
    const groups = service.buildParetoGroups(categorized, rules);
    expect(groups.map((g) => g.iban)).toEqual(['BE88000033334444', 'BE77000055556666']);
  });

  it('catégorise correctement les paiements carte sans IBAN (codes postaux, accents, motifs Pareto)', () => {
    const txs: Transaction[] = [
      {
        id: 'card_1',
        date: '2026-11-25',
        amount: -133.69,
        currency: 'EUR',
        accountIban: 'BE75001744947851',
        counterpartyName: 'INTERMARCHE NANINNE 5100 NAMUR',
        details:
          'PAIEMENT AVEC LA CARTE DE DEBIT NUMERO 4871 04XX XXXX 9296 INTERMARCHE NANINNE 5100 NAMUR 25/11/2026 09:48 BANCONTACT',
      },
      {
        id: 'card_2',
        date: '2026-11-24',
        amount: -31.0,
        currency: 'EUR',
        accountIban: 'BE75001744947851',
        counterpartyName: 'FRITAPAPA WIERDE 5100 NAMEN',
        details:
          'PAIEMENT AVEC LA CARTE DE DEBIT NUMERO 4871 04XX XXXX 8858 FRITAPAPA WIERDE 5100 NAMEN 24/11/2026 18:20 BANCONTACT',
      },
      {
        id: 'card_3',
        date: '2026-11-21',
        amount: -110.92,
        currency: 'EUR',
        accountIban: 'BE75001744947851',
        counterpartyName: 'C&A 008 NAMUR NAMUR',
        details:
          'PAIEMENT AVEC LA CARTE DE DEBIT NUMERO 4871 04XX XXXX 8858 C&A 008 NAMUR NAMUR 21/11/2026 VISA DEBIT',
      },
    ];

    // 1. Chaque motif suggéré par Pareto doit toujours correspondre à ses propres transactions
    const groups = service.buildParetoGroups(txs, rules);
    expect(groups.length).toBe(3);
    for (const g of groups) {
      for (const tx of g.transactions) {
        expect(
          service.matchesKeywordRule(tx, { pattern: g.suggestedPattern, isRegex: false }),
        ).toBe(true);
      }
    }
    expect(groups.find((g) => g.transactions[0].id === 'card_1')?.suggestedPattern).toBe(
      'INTERMARCHE NANINNE',
    );
    expect(groups.find((g) => g.transactions[0].id === 'card_3')?.suggestedPattern).toBe(
      'C&A 008 NAMUR NAMUR',
    );

    // 2. Règles avec anciens motifs (sans code postal) ou avec accents doivent aussi correspondre
    const updatedRules: RulesConfig = {
      ...rules,
      keywordRules: [
        ...rules.keywordRules,
        {
          id: 'kw_inter',
          pattern: 'INTERMARCHÉ NANINNE NAMUR',
          isRegex: false,
          merchant: 'Intermarché Naninne',
          categoryId: 'alimentation-courses',
        },
        {
          id: 'kw_frit',
          pattern: 'FRITAPAPA WIERDE NAMEN',
          isRegex: false,
          merchant: 'Fritapapa',
          categoryId: 'alimentation-restaurants',
        },
        {
          id: 'kw_ca',
          pattern: 'C&A NAMUR NAMUR',
          isRegex: false,
          merchant: 'C&A',
          categoryId: 'loisirs-shopping-achats',
        },
      ],
    };

    const recat = service.categorizeAll(txs, updatedRules);
    expect(recat[0].categoryId).toBe('alimentation-courses');
    expect(recat[1].categoryId).toBe('alimentation-restaurants');
    expect(recat[2].categoryId).toBe('loisirs-shopping-achats');
    expect(service.buildParetoGroups(recat, updatedRules).length).toBe(0);
  });
});
