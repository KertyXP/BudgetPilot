import { TestBed } from '@angular/core/testing';
import { CategorizationEngineService } from './categorization-engine.service';
import {
  RulesConfig,
  Transaction,
  UNCATEGORIZED_ID,
  buildCategoryTree,
  createDefaultRulesConfig,
  flattenCategoryTree,
  formatIsoDateFr,
  getCategoryAndDescendantIds,
  getCategoryFullLabel,
  getLevel1Category,
  isInternalTransferCategory,
  parseTransactionPreview,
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

  it('gère les catégories multi-niveaux (arbre récursif, parent racine, chemin complet, descendants et protection cycles)', () => {
    const categories = [
      ...rules.categories,
      {
        id: 'alimentation-restaurants-fastfood',
        name: 'Fast-food',
        color: '#fb923c',
        parentId: 'alimentation-restaurants',
      },
      {
        id: 'alimentation-restaurants-fastfood-burgers',
        name: 'Burgers',
        color: '#fdba74',
        parentId: 'alimentation-restaurants-fastfood',
      },
      {
        id: 'epargne-compte',
        name: 'Compte épargne',
        color: '#8b5cf6',
        parentId: 'epargne',
      },
    ];
    const epargneIdx = categories.findIndex((c) => c.id === 'epargne');
    categories[epargneIdx] = { ...categories[epargneIdx], isInternalTransfer: true };

    const catMap = new Map(categories.map((c) => [c.id, c]));
    const tree = buildCategoryTree(categories);

    const fraisFixesNode = tree.find((n) => n.category.id === 'frais-fixes');
    expect(fraisFixesNode).toBeDefined();
    expect(fraisFixesNode!.children.map((c) => c.category.name)).toEqual([
      'Crédit habitation',
      'Abonnements',
      'Assurances',
      'Énergie et eau',
      'Autre',
    ]);

    const alimNode = tree.find((n) => n.category.id === 'alimentation-boissons');
    expect(alimNode?.children.map((c) => c.category.name)).toEqual([
      'Courses',
      'Café & snack',
      'Restaurants',
    ]);

    const restoNode = alimNode?.children.find((c) => c.category.id === 'alimentation-restaurants');
    expect(restoNode?.depth).toBe(1);
    expect(restoNode?.children.map((c) => c.category.name)).toEqual(['Fast-food']);
    expect(restoNode?.children[0].depth).toBe(2);
    expect(restoNode?.children[0].children.map((c) => c.category.name)).toEqual(['Burgers']);
    expect(restoNode?.children[0].children[0].depth).toBe(3);

    const diversNode = tree.find((n) => n.category.id === 'divers');
    expect(diversNode?.children.length).toBe(0);

    // Remontée jusqu'à la racine et chemin complet sur 4 niveaux
    expect(getLevel1Category('alimentation-restaurants-fastfood-burgers', catMap)?.id).toBe(
      'alimentation-boissons',
    );
    expect(getCategoryFullLabel('alimentation-restaurants-fastfood-burgers', catMap)).toBe(
      'Alimentation et boissons › Restaurants › Fast-food › Burgers',
    );
    expect(getCategoryFullLabel('divers', catMap)).toBe('Divers');

    // Descendants récursifs
    const alimDescendants = getCategoryAndDescendantIds('alimentation-boissons', categories);
    expect(alimDescendants.has('alimentation-boissons')).toBe(true);
    expect(alimDescendants.has('alimentation-restaurants')).toBe(true);
    expect(alimDescendants.has('alimentation-restaurants-fastfood')).toBe(true);
    expect(alimDescendants.has('alimentation-restaurants-fastfood-burgers')).toBe(true);
    expect(alimDescendants.has('frais-fixes')).toBe(false);

    // Transfert interne hérité sur toute la chaîne d'ancêtres
    expect(isInternalTransferCategory('epargne-compte', catMap)).toBe(true);

    // Aplatissement préfixe pour les <select>
    const flat = flattenCategoryTree(tree);
    const burgerOpt = flat.find((o) => o.category.id === 'alimentation-restaurants-fastfood-burgers');
    expect(burgerOpt?.depth).toBe(3);
    expect(burgerOpt?.fullLabel).toBe(
      'Alimentation et boissons › Restaurants › Fast-food › Burgers',
    );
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

  it('ne masque pas les opérations normales d’un second compte quand une règle de transfert ignoré n’a qu’une seule extrémité', () => {
    rules.ignoredTransferRules = [
      {
        id: 'ign_single',
        label: 'Marchal Simon',
        destination: 'BE85001335001906',
        bidirectional: true,
        enabled: true,
      },
    ];

    // Sur le compte commun : virement reçu DE BE85001335001906 -> doit être ignoré
    const transferFromPersonal: Transaction = {
      id: 'tx_transfer',
      date: '2026-11-25',
      amount: 2100,
      currency: 'EUR',
      accountIban: 'BE75001744947851',
      counterpartyIban: 'BE85001335001906',
      counterpartyName: 'MARCHAL SIMON',
      details: 'VIREMENT EN EUROS',
    };

    // Sur le compte perso (BE85001335001906) : salaire NSI -> NE DOIT PAS être ignoré !
    const salaryOnPersonal: Transaction = {
      id: 'tx_salary',
      date: '2026-11-24',
      amount: 3705.1,
      currency: 'EUR',
      accountIban: 'BE85001335001906',
      counterpartyIban: 'BE73240053666060',
      counterpartyName: 'NSI',
      details: '/A/ 301126 REMUNERATION',
    };

    // Sur le compte perso (BE85001335001906) : paiement carte -> NE DOIT PAS être ignoré !
    const cardOnPersonal: Transaction = {
      id: 'tx_card',
      date: '2026-11-30',
      amount: -23.2,
      currency: 'EUR',
      accountIban: 'BE85001335001906',
      counterpartyName: 'THAI CAFE NAMUR',
      details: 'PAIEMENT PAR CARTE THAI CAFE NAMUR',
    };

    const categorized = service.categorizeAll(
      [transferFromPersonal, salaryOnPersonal, cardOnPersonal],
      rules,
    );

    expect(categorized[0].ignoredTransfer).toBe(true);
    expect(categorized[1].ignoredTransfer).toBe(false);
    expect(categorized[2].ignoredTransfer).toBe(false);

    const groups = service.buildParetoGroups(categorized, rules);
    expect(groups.length).toBe(2);
    expect(groups.some((g) => g.iban === 'BE73240053666060')).toBe(true);
    expect(groups.some((g) => g.displayLabel === 'THAI CAFE NAMUR')).toBe(true);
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

  it('formate lisiblement l’aperçu bancaire (date, communication, canal et reste pertinent sans bruit Fortis)', () => {
    expect(formatIsoDateFr('2026-11-25')).toBe('25/11/2026');

    const wireTx: Transaction = {
      id: 'w1',
      date: '2026-11-22',
      amount: -1097,
      currency: 'EUR',
      counterpartyName: 'ERAL SRL',
      details:
        'Marchal Noemie et Manon mercredi 13h50 — VIREMENT EN EUROS AU COMPTE BE58 1424 0242 9379 BIC GEBABEBB VIA MOBILE BANKING ERAL SRL COMMUNICATION : MARCHAL NOEMIE ET MANON MERCREDI 13H5 0 REFERENCE BANQUE : 2611221842008333 DATE VALEUR : 22/11/2026',
    };
    const wirePreview = parseTransactionPreview(wireTx, 'ERAL SRL');
    expect(wirePreview.communication).toBe('Marchal Noemie et Manon mercredi 13h50');
    expect(wirePreview.channel).toBe('Virement · Mobile Banking');
    expect(wirePreview.extra).toBe('');

    const cardTx: Transaction = {
      id: 'c1',
      date: '2026-11-25',
      amount: -133.69,
      currency: 'EUR',
      counterpartyName: 'INTERMARCHE NANINNE 5100 NAMUR',
      details:
        'PAIEMENT AVEC LA CARTE DE DEBIT NUMERO 4871 04XX XXXX 9296 INTERMARCHE NANINNE 5100 NAMUR 25/11/2026 09:48 BANCONTACT REFERENCE BANQUE : 2611251024167611 DATE VALEUR : 25/11/2026',
    };
    const cardPreview = parseTransactionPreview(cardTx, 'INTERMARCHE NANINNE');
    expect(cardPreview.communication).toBe('');
    expect(cardPreview.channel).toBe('Bancontact');
    expect(cardPreview.extra).toBe('09:48');

    const domTx: Transaction = {
      id: 'd1',
      date: '2026-11-24',
      amount: -10.99,
      currency: 'EUR',
      counterpartyName: 'PayPal Europe S.a.r.l. et Cie S.C.A',
      details:
        'DOMICILIATION EUROPEENNE DE PAYPAL EUROPE S.A.R.L. ET CIE S.C.A NUMERO DE MANDAT : 4YNJ224Y6UYY6 REFERENCE : 1054626875109 COMMUNICATION : 1054626875109/PAYPAL REFERENCE BANQUE : 2611240646178201 DATE VALEUR : 24/11/2026',
    };
    const domPreview = parseTransactionPreview(domTx, 'PayPal Europe S.a.r.l. et Cie S.C.A');
    expect(domPreview.communication).toBe('1054626875109/PAYPAL');
    expect(domPreview.channel).toBe('Domiciliation');
  });

  it('génère un lot dédupliqué de propositions de règles IBAN et mots-clés depuis des transactions sélectionnées', () => {
    const selected: Transaction[] = [
      {
        id: 'p1',
        date: '2026-10-01',
        amount: -24.5,
        currency: 'EUR',
        counterpartyIban: 'BE11 1111 1111 1111',
        counterpartyName: 'PHARMACIE DU CENTRE SRL',
        details: 'Virement pharmacie',
      },
      {
        id: 'p2',
        date: '2026-10-05',
        amount: -18.0,
        currency: 'EUR',
        counterpartyIban: 'BE11111111111111',
        counterpartyName: 'PHARMACIE DU CENTRE SRL',
        details: 'Virement pharmacie 2',
      },
      {
        id: 'p3',
        date: '2026-10-10',
        amount: -42.0,
        currency: 'EUR',
        counterpartyIban: 'BE22 2222 2222 2222',
        counterpartyName: 'PHARMACIE DE LA GARE',
        details: 'Virement pharmacie gare',
      },
      {
        id: 'p4',
        date: '2026-10-12',
        amount: -15.3,
        currency: 'EUR',
        counterpartyName: 'PHARMACIE NAMUR 5000 NAMUR',
        details: 'Paiement carte',
      },
      {
        id: 'p5',
        date: '2026-10-15',
        amount: -950,
        currency: 'EUR',
        counterpartyIban: 'BE68 5390 0754 7034',
        counterpartyName: 'DUPONT IMMO',
        details: 'Déjà couvert par une règle IBAN',
      },
    ];

    const drafts = service.buildRuleDraftsFromTransactions(selected, rules);

    expect(drafts.length).toBe(4);
    const ibanDrafts = drafts.filter((d) => d.ruleType === 'iban');
    const kwDrafts = drafts.filter((d) => d.ruleType === 'keyword');
    expect(ibanDrafts.length).toBe(3);
    expect(kwDrafts.length).toBe(1);

    const centre = ibanDrafts.find((d) => d.iban === 'BE11111111111111');
    expect(centre?.selectedTxCount).toBe(2);
    expect(centre?.merchant).toBe('Pharmacie Du Centre');
    expect(centre?.alreadyExists).toBe(false);

    const existing = ibanDrafts.find((d) => d.iban === 'BE68539007547034');
    expect(existing?.alreadyExists).toBe(true);
    expect(existing?.merchant).toBe('Propriétaire Loyer');

    expect(kwDrafts[0].pattern).toBe('PHARMACIE NAMUR');
    expect(kwDrafts[0].selectedTxCount).toBe(1);
  });

  it('consolide plusieurs IBAN via ibanGroups : unifie merchantName, hérite de la catégorie d’un IBAN frère et fusionne dans la vue groupée', () => {
    const groupedRules: RulesConfig = {
      ...rules,
      ibanRules: {
        ...rules.ibanRules,
        BE11111111111111: {
          merchant: 'Ancien Nom Mario',
          categoryId: 'alimentation-restaurants',
        },
      },
      ibanGroups: [
        {
          id: 'grp_mario',
          name: 'Pizzeria Mario',
          ibans: ['BE11111111111111', 'BE22222222222222'],
        },
      ],
    };

    const txs: Transaction[] = [
      {
        id: 'm1',
        date: '2026-09-10',
        amount: -45,
        currency: 'EUR',
        counterpartyIban: 'BE11 1111 1111 1111',
        counterpartyName: 'MARIO SPRL',
        details: 'Dîner septembre',
      },
      {
        id: 'm2',
        date: '2026-10-15',
        amount: -55,
        currency: 'EUR',
        counterpartyIban: 'BE22 2222 2222 2222',
        counterpartyName: 'MARIO NEW SRL',
        details: 'Dîner octobre (nouvel IBAN)',
      },
      {
        id: 'other',
        date: '2026-10-20',
        amount: -30,
        currency: 'EUR',
        counterpartyIban: 'BE33 3333 3333 3333',
        counterpartyName: 'AUTRE RESTO',
        details: 'Autre restaurant',
      },
    ];

    const categorized = service.categorizeAll(txs, groupedRules);
    // Les deux IBAN du groupe prennent le nom unifié "Pizzeria Mario" et héritent de "Restaurants"
    expect(categorized[0].merchantName).toBe('Pizzeria Mario');
    expect(categorized[0].categoryId).toBe('alimentation-restaurants');
    expect(categorized[1].merchantName).toBe('Pizzeria Mario');
    expect(categorized[1].categoryId).toBe('alimentation-restaurants');
    expect(categorized[2].categoryId).toBe(UNCATEGORIZED_ID);

    // En vue groupée, les 2 IBAN sont fusionnés en un seul groupe de -100 €
    const grouped = service.buildTransactionGroups(categorized, groupedRules.ibanGroups);
    expect(grouped.length).toBe(2);
    expect(grouped[0].groupType).toBe('iban_group');
    expect(grouped[0].ibanGroupId).toBe('grp_mario');
    expect(grouped[0].displayLabel).toBe('Pizzeria Mario');
    expect(grouped[0].count).toBe(2);
    expect(grouped[0].totalSignedAmount).toBe(-100);
    expect(grouped[0].ibans).toEqual(['BE11111111111111', 'BE22222222222222']);

    // Les brouillons de règles restent par IBAN individuel mais pré-remplissent le nom du groupe
    const drafts = service.buildRuleDraftsFromTransactions([categorized[0], categorized[1]], groupedRules);
    expect(drafts.length).toBe(2);
    expect(drafts.every((d) => d.ruleType === 'iban' && d.merchant === 'Pizzeria Mario')).toBe(true);
  });

  it('ignore les opérations correspondant à une règle d’exclusion par mot-clé ou regex', () => {
    rules.ignoredTransferRules = [
      {
        id: 'ign_kw',
        label: 'Retraits espèces',
        keyword: 'retrait especes',
        isRegex: false,
        enabled: true,
      },
      {
        id: 'ign_rx',
        label: 'Revolut top-up',
        keyword: '^REVOLUT\\*\\d+',
        isRegex: true,
        enabled: true,
      },
    ];

    const txs: Transaction[] = [
      {
        id: 't_atm',
        date: '2026-11-01',
        amount: -80,
        currency: 'EUR',
        counterpartyName: 'GUICHET FORTIS',
        details: 'Retrait espèces Bancontact',
      },
      {
        id: 't_rev',
        date: '2026-11-02',
        amount: -200,
        currency: 'EUR',
        counterpartyName: 'REVOLUT*4821',
        details: 'Top up Revolut',
      },
      {
        id: 't_keep',
        date: '2026-11-03',
        amount: -35,
        currency: 'EUR',
        counterpartyName: 'DELHAIZE',
        details: 'Courses',
      },
    ];

    const res = service.categorizeAll(txs, rules);
    expect(res[0].ignoredTransfer).toBe(true);
    expect(res[1].ignoredTransfer).toBe(true);
    expect(res[2].ignoredTransfer).toBe(false);
  });
});
