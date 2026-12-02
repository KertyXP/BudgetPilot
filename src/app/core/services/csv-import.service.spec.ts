import { TestBed } from '@angular/core/testing';
import { CsvImportService } from './csv-import.service';

describe('CsvImportService (BNP Paribas Fortis)', () => {
  let service: CsvImportService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(CsvImportService);
  });

  it('parse correctement les montants au format européen et anglo-saxon', () => {
    expect(service.parseEuropeanAmount('-12,50')).toBe(-12.5);
    expect(service.parseEuropeanAmount('-4.00')).toBe(-4);
    expect(service.parseEuropeanAmount('1.250,00')).toBe(1250);
    expect(service.parseEuropeanAmount('-1 250,75 €')).toBe(-1250.75);
    expect(service.parseEuropeanAmount('+2500,00')).toBe(2500);
    expect(service.parseEuropeanAmount('42.90')).toBe(42.9);
    expect(service.parseEuropeanAmount('')).toBeNull();
  });

  it('parse correctement les dates DD/MM/YYYY en ISO YYYY-MM-DD', () => {
    expect(service.parseDateToIso('15/03/2026')).toBe('2026-03-15');
    expect(service.parseDateToIso('25/11/2026')).toBe('2026-11-25');
    expect(service.parseDateToIso('01-12-2025')).toBe('2025-12-01');
    expect(service.parseDateToIso('2026-04-20')).toBe('2026-04-20');
    expect(service.parseDateToIso('31/02/2026')).toBeNull();
  });

  it('parse le format réel BNP Paribas Fortis (Nº de séquence incomplet "2026-", paiement carte, Statut Accepté/Refusé, Communication + Détails)', async () => {
    const csv = [
      "Nº de séquence;Date d'exécution;Date valeur;Montant;Devise du compte;Numéro de compte;Type de transaction;Contrepartie;Nom de la contrepartie;Communication;Détails;Statut;Motif du refus",
      '2026-;25/11/2026;24/11/2026;-4.00;EUR;BE75001744947851;Paiement par carte;;;;PAIEMENT AVEC LA CARTE DE DEBIT NUMERO 4871 04XX XXXX 8858 DR LAURENT GUIOT NAMUR 24/11/2026 VISA DEBIT - Google Pay REFERENCE BANQUE : 2611251424241850 DATE VALEUR : 24/11/2026 ;Accepté;',
      '2026-;25/11/2026;24/11/2026;-18.50;EUR;BE75001744947851;Paiement par carte;;;;PAIEMENT AVEC LA CARTE DE DEBIT NUMERO 4871 04XX XXXX 8858 DELHAIZE NAMUR 24/11/2026 BANCONTACT REFERENCE BANQUE : 2611251424249999 DATE VALEUR : 24/11/2026 ;Accepté;',
      '2026-0142;20/11/2026;20/11/2026;-750.00;EUR;BE75001744947851;Virement en euros;BE68539007547034;PROPRIETAIRE IMMO;Loyer novembre 2026;VIREMENT EUROPEEN;Accepté;',
      '2026-;19/11/2026;19/11/2026;-50.00;EUR;BE75001744947851;Paiement par carte;;;;PAIEMENT ECHOUE;Refusé;Solde insuffisant',
    ].join('\n');

    const res = await service.parseFortisCsvText(csv, 'CSV_2026-11-25-20.28.csv', 'UTF-8', new Set());

    // La ligne "Refusé" est ignorée avec un avertissement
    expect(res.warnings.length).toBe(1);
    expect(res.warnings[0]).toContain('Refusé');
    expect(res.warnings[0]).toContain('Solde insuffisant');

    // Les 2 lignes avec "2026-" ne doivent PAS entrer en collision entre elles !
    expect(res.parsedTransactions.length).toBe(3);
    expect(res.newTransactions.length).toBe(3);
    expect(res.duplicateCount).toBe(0);

    const card1 = res.newTransactions[0];
    expect(card1.sequenceNumber).toBeUndefined();
    expect(card1.date).toBe('2026-11-25');
    expect(card1.amount).toBe(-4);
    expect(card1.accountIban).toBe('BE75001744947851');
    expect(card1.counterpartyIban).toBeUndefined();
    expect(card1.counterpartyName).toBe('DR LAURENT GUIOT NAMUR');

    const card2 = res.newTransactions[1];
    expect(card2.sequenceNumber).toBeUndefined();
    expect(card2.accountIban).toBe('BE75001744947851');
    expect(card2.counterpartyName).toBe('DELHAIZE NAMUR');
    expect(card2.id).not.toBe(card1.id);

    const wire = res.newTransactions[2];
    expect(wire.sequenceNumber).toBe('2026-0142');
    expect(wire.accountIban).toBe('BE75001744947851');
    expect(wire.counterpartyIban).toBe('BE68539007547034');
    expect(wire.counterpartyName).toBe('PROPRIETAIRE IMMO');
    expect(wire.details).toContain('Loyer novembre 2026');
    expect(wire.details).toContain('VIREMENT EUROPEEN');
  });

  it('déduplique par numéro de séquence valide et gère 2 paiements identiques le même jour sans séquence', async () => {
    const csv = [
      "Numéro de séquence;Date d'exécution;Date valeur;Montant;Devise du compte;Compte de la contrepartie;Nom de la contrepartie;Détails",
      '2026-0001;15/03/2026;15/03/2026;-45,80;EUR;BE68 5390 0754 7034;DELHAIZE SA;PAIEMENT PAR CARTE DELHAIZE',
      '2026-0001;15/03/2026;15/03/2026;-45,80;EUR;BE68 5390 0754 7034;DELHAIZE SA;PAIEMENT PAR CARTE DELHAIZE',
      ';16/03/2026;16/03/2026;-3,50;EUR;;BOULANGERIE PAUL;CAFE MATIN',
      ';16/03/2026;16/03/2026;-3,50;EUR;;BOULANGERIE PAUL;CAFE MATIN',
      '2026-0002;17/03/2026;17/03/2026;2.850,00;EUR;BE12 0010 0000 0000;EMPLOYEUR SA;SALAIRE MARS',
    ].join('\n');

    const firstPass = await service.parseFortisCsvText(csv, 'fortis_mars.csv', 'UTF-8', new Set());

    expect(firstPass.parsedTransactions.length).toBe(5);
    expect(firstPass.newTransactions.length).toBe(4);
    expect(firstPass.duplicateCount).toBe(1);

    const existingIds = new Set(firstPass.newTransactions.map((t) => t.id));
    const secondPass = await service.parseFortisCsvText(
      csv,
      'fortis_mars.csv',
      'UTF-8',
      existingIds,
    );
    expect(secondPass.newTransactions.length).toBe(0);
    expect(secondPass.duplicateCount).toBe(5);
  });

  it('ne crée pas de faux doublons entre deux comptes Fortis ayant le même numéro de séquence', async () => {
    const account1Csv = [
      "Nº de séquence;Date d'exécution;Date valeur;Montant;Devise du compte;Numéro de compte;Type de transaction;Contrepartie;Nom de la contrepartie;Communication;Détails;Statut;Motif du refus",
      '2026-00275;10/05/2026;10/05/2026;-42.00;EUR;BE75001744947851;Paiement par carte;;;;DELHAIZE NAMUR;Accepté;',
    ].join('\n');

    const account2Csv = [
      "Nº de séquence;Date d'exécution;Date valeur;Montant;Devise du compte;Numéro de compte;Type de transaction;Contrepartie;Nom de la contrepartie;Communication;Détails;Statut;Motif du refus",
      '2026-00275;24/11/2026;24/11/2026;3705.10;EUR;BE85001335001906;Virement en euros;BE73240053666060;NSI;/A/ 301126 REMUNERATION;VIREMENT EN EUROS NSI;Accepté;',
    ].join('\n');

    const first = await service.parseFortisCsvText(account1Csv, 'compte_commun.csv', 'UTF-8', []);
    expect(first.newTransactions.length).toBe(1);

    const second = await service.parseFortisCsvText(
      account2Csv,
      'compte_perso.csv',
      'UTF-8',
      first.newTransactions,
    );
    expect(second.newTransactions.length).toBe(1);
    expect(second.duplicateCount).toBe(0);
    expect(second.newTransactions[0].counterpartyName).toBe('NSI');
    expect(second.newTransactions[0].amount).toBe(3705.1);
    expect(second.newTransactions[0].id).not.toBe(first.newTransactions[0].id);
  });

  it('reste rétrocompatible avec les anciens IDs sans IBAN de compte (déduplique le même compte, importe un autre compte)', async () => {
    const legacyId = await service.computeDeterministicId(
      {
        sequenceNumber: '2026-00275',
        date: '2026-05-10',
        amount: -42,
        counterpartyName: 'DELHAIZE NAMUR',
        details: 'DELHAIZE NAMUR',
      },
      new Map(),
    );

    const existingLegacyTransactions = [
      {
        id: legacyId,
        sequenceNumber: '2026-00275',
        date: '2026-05-10',
        amount: -42,
        currency: 'EUR',
        accountIban: 'BE75001744947851',
        counterpartyName: 'DELHAIZE NAMUR',
        details: 'DELHAIZE NAMUR',
      },
    ];

    // Ré-import du MÊME compte -> doit être ignoré comme doublon malgré le changement de format d'ID
    const sameAccountCsv = [
      "Nº de séquence;Date d'exécution;Date valeur;Montant;Devise du compte;Numéro de compte;Type de transaction;Contrepartie;Nom de la contrepartie;Communication;Détails;Statut;Motif du refus",
      '2026-00275;10/05/2026;10/05/2026;-42.00;EUR;BE75001744947851;Paiement par carte;;;;DELHAIZE NAMUR;Accepté;',
    ].join('\n');
    const sameAccountRes = await service.parseFortisCsvText(
      sameAccountCsv,
      'compte_commun.csv',
      'UTF-8',
      existingLegacyTransactions,
    );
    expect(sameAccountRes.newTransactions.length).toBe(0);
    expect(sameAccountRes.duplicateCount).toBe(1);

    // Import d'un AUTRE compte avec le même numéro de séquence -> doit être importé !
    const otherAccountCsv = [
      "Nº de séquence;Date d'exécution;Date valeur;Montant;Devise du compte;Numéro de compte;Type de transaction;Contrepartie;Nom de la contrepartie;Communication;Détails;Statut;Motif du refus",
      '2026-00275;24/11/2026;24/11/2026;3705.10;EUR;BE85001335001906;Virement en euros;BE73240053666060;NSI;/A/ 301126 REMUNERATION;VIREMENT EN EUROS NSI;Accepté;',
    ].join('\n');
    const otherAccountRes = await service.parseFortisCsvText(
      otherAccountCsv,
      'compte_perso.csv',
      'UTF-8',
      existingLegacyTransactions,
    );
    expect(otherAccountRes.newTransactions.length).toBe(1);
    expect(otherAccountRes.duplicateCount).toBe(0);
    expect(otherAccountRes.newTransactions[0].counterpartyName).toBe('NSI');
  });

  it('déduplique aussi les anciennes transactions sans numéro de séquence ni accountIban lors d’un ré-import', async () => {
    const legacyUnnumberedId = await service.computeDeterministicId(
      {
        date: '2026-11-25',
        amount: -4,
        counterpartyName: 'DR LAURENT GUIOT NAMUR',
        details:
          'PAIEMENT AVEC LA CARTE DE DEBIT NUMERO 4871 04XX XXXX 8858 DR LAURENT GUIOT NAMUR 24/11/2026 VISA DEBIT - Google Pay REFERENCE BANQUE : 2611251424241850 DATE VALEUR : 24/11/2026',
      },
      new Map(),
    );

    const existingLegacy = [
      {
        id: legacyUnnumberedId,
        date: '2026-11-25',
        amount: -4,
        currency: 'EUR',
        counterpartyName: 'DR LAURENT GUIOT NAMUR',
        details:
          'PAIEMENT AVEC LA CARTE DE DEBIT NUMERO 4871 04XX XXXX 8858 DR LAURENT GUIOT NAMUR 24/11/2026 VISA DEBIT - Google Pay REFERENCE BANQUE : 2611251424241850 DATE VALEUR : 24/11/2026',
      },
    ];

    const reimportCsv = [
      "Nº de séquence;Date d'exécution;Date valeur;Montant;Devise du compte;Numéro de compte;Type de transaction;Contrepartie;Nom de la contrepartie;Communication;Détails;Statut;Motif du refus",
      '2026-;25/11/2026;24/11/2026;-4.00;EUR;BE75001744947851;Paiement par carte;;;;PAIEMENT AVEC LA CARTE DE DEBIT NUMERO 4871 04XX XXXX 8858 DR LAURENT GUIOT NAMUR 24/11/2026 VISA DEBIT - Google Pay REFERENCE BANQUE : 2611251424241850 DATE VALEUR : 24/11/2026 ;Accepté;',
    ].join('\n');

    const res = await service.parseFortisCsvText(reimportCsv, 'reimport.csv', 'UTF-8', existingLegacy);
    expect(res.newTransactions.length).toBe(0);
    expect(res.duplicateCount).toBe(1);
  });

  it('ne bloque pas un second compte si une ancienne transaction d’un autre compte porte un accountIban corrompu sur le même numéro de séquence', async () => {
    const legacyId = await service.computeDeterministicId(
      {
        sequenceNumber: '2026-00275',
        date: '2026-04-15',
        amount: -32.5,
        counterpartyName: 'DELHAIZE NAMUR',
        details: 'DELHAIZE NAMUR',
      },
      new Map(),
    );

    // Scénario réel : ancienne transaction du compte 7851 ayant reçu par erreur l'IBAN 1906
    const corruptedExisting = [
      {
        id: legacyId,
        sequenceNumber: '2026-00275',
        date: '2026-04-15',
        amount: -32.5,
        currency: 'EUR',
        accountIban: 'BE85001335001906',
        counterpartyName: 'DELHAIZE NAMUR',
        details: 'DELHAIZE NAMUR',
      },
    ];

    const real1906Csv = [
      "Nº de séquence;Date d'exécution;Date valeur;Montant;Devise du compte;Numéro de compte;Type de transaction;Contrepartie;Nom de la contrepartie;Communication;Détails;Statut;Motif du refus",
      '2026-00275;24/11/2026;24/11/2026;3705.10;EUR;BE85001335001906;Virement en euros;BE73240053666060;NSI;/A/ 301126 REMUNERATION;VIREMENT EN EUROS NSI;Accepté;',
    ].join('\n');

    const res = await service.parseFortisCsvText(real1906Csv, 'perso_2026.csv', 'UTF-8', corruptedExisting);
    expect(res.newTransactions.length).toBe(1);
    expect(res.duplicateCount).toBe(0);
    expect(res.newTransactions[0].counterpartyName).toBe('NSI');
    expect(res.newTransactions[0].amount).toBe(3705.1);
  });
});
