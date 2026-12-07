import { TestBed } from '@angular/core/testing';
import { Transaction, createDefaultRulesConfig } from '../../models';
import { TransactionReconciliationService } from './transaction-reconciliation.service';

describe('TransactionReconciliationService', () => {
  let service: TransactionReconciliationService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(TransactionReconciliationService);
  });

  it('detects legacy duplicate sequence entries', () => {
    const txs: Transaction[] = [
      {
        id: 'legacy_1',
        sequenceNumber: '2026-0001',
        date: '2026-03-01',
        amount: -45,
        currency: 'EUR',
        counterpartyName: 'DELHAIZE',
        details: 'Courses',
      },
      {
        id: 'new_1',
        sequenceNumber: '2026-0001',
        date: '2026-03-01',
        amount: -45,
        currency: 'EUR',
        accountIban: 'BE68539007547034',
        counterpartyName: 'DELHAIZE',
        details: 'Courses',
      },
    ];

    expect(service.countSuspectedDuplicates(txs)).toBe(1);
  });

  it('rebuilds canonical transactions from archives while preserving manual overrides and orphans', () => {
    const rules = createDefaultRulesConfig();
    const existing: Transaction[] = [
      {
        id: 'tx_1',
        sequenceNumber: '2026-0010',
        date: '2026-04-10',
        amount: -80,
        currency: 'EUR',
        counterpartyName: 'BISTRO',
        details: 'Dinner',
        categoryId: 'alimentation-restaurants',
        manualOverride: true,
      },
      {
        id: 'orphan_1',
        date: '2026-01-05',
        amount: -12,
        currency: 'EUR',
        counterpartyName: 'CASH',
        details: 'Manual entry',
      },
    ];

    const archiveTx: Transaction = {
      id: 'tx_1',
      sequenceNumber: '2026-0010',
      date: '2026-04-10',
      amount: -80,
      currency: 'EUR',
      accountIban: 'BE68539007547034',
      counterpartyName: 'BISTRO',
      details: 'Dinner',
    };

    const result = service.rebuildFromArchives({
      existingTransactions: existing,
      archives: [
        {
          archiveFileId: 'drive_file_1',
          fileName: 'export.csv',
          tagId: 'tag_main',
          transactions: [archiveTx],
        },
      ],
      rules,
    });

    expect(result.finalTransactions).toHaveLength(2);
    const rebuiltTx = result.finalTransactions.find((t) => t.id === 'tx_1')!;
    expect(rebuiltTx.manualOverride).toBe(true);
    expect(rebuiltTx.categoryId).toBe('alimentation-restaurants');
    expect(rebuiltTx.sourceFileId).toBe('drive_file_1');
    expect(result.updatedRules.accountFileTags?.['BE68539007547034']).toBe('tag_main');
    expect(result.finalTransactions.some((t) => t.id === 'orphan_1')).toBe(true);
  });
});
