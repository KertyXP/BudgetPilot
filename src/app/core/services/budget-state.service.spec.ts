import { TestBed } from '@angular/core/testing';
import {
  DEFAULT_CATEGORIES,
  DriveConflictError,
  DriveProject,
  ProjectFiles,
  RulesConfig,
  Transaction,
  UNCATEGORIZED_ID,
  createDefaultRulesConfig,
} from '../../models';
import { GoogleDriveService } from '../drive/google-drive.service';
import { BACKGROUND_SYNC_DEBOUNCE_MS, BudgetStateService } from './budget-state.service';
import { ToastService } from './toast.service';

const TEST_PROJECT: DriveProject = {
  id: 'proj_1',
  name: 'Test Budget',
  modifiedTime: '2026-12-01T10:00:00.000Z',
};

const TEST_FILES: ProjectFiles = {
  project: TEST_PROJECT,
  rulesFileId: 'rules_file_1',
  rulesModifiedTime: '2026-12-01T10:00:00.000Z',
  transactionsFileId: 'tx_file_1',
  transactionsModifiedTime: '2026-12-01T10:00:00.000Z',
  rawExportsFolderId: 'raw_folder_1',
};

function makeTransactions(): Transaction[] {
  return [
    {
      id: 'tx_1',
      date: '2026-12-05',
      amount: -42.5,
      currency: 'EUR',
      counterpartyIban: 'BE11111111111111',
      counterpartyName: 'DELHAIZE NAMUR',
      details: 'Paiement carte DELHAIZE',
      categoryId: UNCATEGORIZED_ID,
    },
    {
      id: 'tx_2',
      date: '2026-12-04',
      amount: -18.0,
      currency: 'EUR',
      counterpartyIban: 'BE11111111111111',
      counterpartyName: 'DELHAIZE NAMUR',
      details: 'Paiement carte DELHAIZE',
      categoryId: UNCATEGORIZED_ID,
    },
    {
      id: 'tx_3',
      date: '2026-12-03',
      amount: -65.0,
      currency: 'EUR',
      counterpartyName: 'TOTAL ENERGIES',
      details: 'Carburant station',
      categoryId: UNCATEGORIZED_ID,
    },
  ];
}

describe('BudgetStateService (optimistic background sync & rollback)', () => {
  let service: BudgetStateService;
  let driveMock: {
    openProject: ReturnType<typeof vi.fn>;
    assertNoConflict: ReturnType<typeof vi.fn>;
    saveJsonFile: ReturnType<typeof vi.fn>;
    clearCache: ReturnType<typeof vi.fn>;
  };
  let toastMock: {
    success: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
    warning: ReturnType<typeof vi.fn>;
    info: ReturnType<typeof vi.fn>;
  };

  async function setupProject(initialRules?: RulesConfig, initialTxs?: Transaction[]): Promise<void> {
    const rules = initialRules ?? createDefaultRulesConfig();
    const transactions = initialTxs ?? makeTransactions();

    driveMock = {
      openProject: vi.fn(async () => ({
        files: { ...TEST_FILES },
        rules,
        transactions,
      })),
      assertNoConflict: vi.fn(async () => undefined),
      saveJsonFile: vi.fn(async (_id, _data, _mod, fileType) =>
        fileType === 'rules' ? '2026-12-02T10:00:00.000Z' : '2026-12-02T10:00:01.000Z',
      ),
      clearCache: vi.fn(),
    };

    toastMock = {
      success: vi.fn(),
      error: vi.fn(),
      warning: vi.fn(),
      info: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        BudgetStateService,
        { provide: GoogleDriveService, useValue: driveMock },
        { provide: ToastService, useValue: toastMock },
      ],
    });

    service = TestBed.inject(BudgetStateService);
    await service.selectProject(TEST_PROJECT);
  }

  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('applies manual categorizations optimistically, coalesces rapid edits, and syncs in background', async () => {
    vi.useFakeTimers();
    await setupProject();

    const targetCat = DEFAULT_CATEGORIES[0].id;

    // 1. Categorize tx_1 and tx_3 rapidly before debounce fires
    const ok1 = await service.setManualCategoryOverride('tx_1', targetCat);
    const ok2 = await service.setManualCategoryOverride('tx_3', targetCat);

    expect(ok1).toBe(true);
    expect(ok2).toBe(true);
    // UI is never blocked by isSaving
    expect(service.isSaving()).toBe(false);
    expect(service.hasPendingBackgroundSync()).toBe(true);
    expect(service.backgroundSyncStatus()).toBe('pending');
    // In-memory state is already updated immediately
    expect(service.transactions().find((t) => t.id === 'tx_1')?.categoryId).toBe(targetCat);
    expect(service.transactions().find((t) => t.id === 'tx_3')?.categoryId).toBe(targetCat);
    // Drive has not been called yet during debounce window
    expect(driveMock.saveJsonFile).not.toHaveBeenCalled();

    // 2. Advance past debounce window -> single coalesced upload of transactions.json only
    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_DEBOUNCE_MS + 50);

    expect(driveMock.assertNoConflict).toHaveBeenCalledTimes(1);
    expect(driveMock.assertNoConflict).toHaveBeenCalledWith(
      TEST_FILES.transactionsFileId,
      TEST_FILES.transactionsModifiedTime,
      'transactions',
    );
    expect(driveMock.saveJsonFile).toHaveBeenCalledTimes(1);
    expect(driveMock.saveJsonFile).toHaveBeenCalledWith(
      TEST_FILES.transactionsFileId,
      expect.objectContaining({ transactions: expect.any(Array) }),
      TEST_FILES.transactionsModifiedTime,
      'transactions',
      true,
      true,
    );
    expect(service.hasPendingBackgroundSync()).toBe(false);
    expect(service.failedTransactionIds().size).toBe(0);
    expect(toastMock.success).toHaveBeenCalledTimes(1);
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it('reverts a manual categorization, marks the transaction failed (red), and shows an error toast on Drive failure', async () => {
    vi.useFakeTimers();
    await setupProject();

    driveMock.saveJsonFile.mockRejectedValueOnce(new Error('Network down'));

    const targetCat = DEFAULT_CATEGORIES[0].id;
    await service.setManualCategoryOverride('tx_1', targetCat);

    // Immediately updated optimistically
    expect(service.transactions().find((t) => t.id === 'tx_1')?.categoryId).toBe(targetCat);
    expect(service.transactions().find((t) => t.id === 'tx_1')?.manualOverride).toBe(true);

    // Trigger background flush -> fails
    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_DEBOUNCE_MS + 50);

    // Rolled back to previous status
    const reverted = service.transactions().find((t) => t.id === 'tx_1');
    expect(reverted?.categoryId).toBe(UNCATEGORIZED_ID);
    expect(reverted?.manualOverride).toBeFalsy();

    // Marked as failed in memory (red background) + error toast
    expect(service.failedTransactionIds().has('tx_1')).toBe(true);
    expect(service.failedTransactionIds().has('tx_2')).toBe(false);
    expect(toastMock.error).toHaveBeenCalledTimes(1);
    expect(service.hasPendingBackgroundSync()).toBe(false);

    // Retrying clears the red highlight immediately and persists when Drive succeeds
    await service.setManualCategoryOverride('tx_1', targetCat);
    expect(service.failedTransactionIds().has('tx_1')).toBe(false);

    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_DEBOUNCE_MS + 50);
    expect(service.transactions().find((t) => t.id === 'tx_1')?.categoryId).toBe(targetCat);
    expect(service.failedTransactionIds().size).toBe(0);
  });

  it('reverts rule creation and marks all affected transactions failed when Drive save fails', async () => {
    vi.useFakeTimers();
    await setupProject();

    driveMock.saveJsonFile.mockRejectedValue(new Error('503 Service Unavailable'));

    const targetCat = DEFAULT_CATEGORIES[0].id;
    await service.addRuleAndRecategorize({
      ruleType: 'iban',
      pattern: 'BE11111111111111',
      merchant: 'Delhaize',
      categoryId: targetCat,
    });

    // Optimistically categorized tx_1 and tx_2 immediately
    expect(service.rules().ibanRules['BE11111111111111']).toBeDefined();
    expect(service.transactions().find((t) => t.id === 'tx_1')?.categoryId).toBe(targetCat);
    expect(service.transactions().find((t) => t.id === 'tx_2')?.categoryId).toBe(targetCat);
    expect(service.transactions().find((t) => t.id === 'tx_3')?.categoryId).toBe(UNCATEGORIZED_ID);

    // Flush fails -> rules & affected transactions revert, tx_1 and tx_2 marked red
    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_DEBOUNCE_MS + 50);

    expect(service.rules().ibanRules['BE11111111111111']).toBeUndefined();
    expect(service.transactions().find((t) => t.id === 'tx_1')?.categoryId).toBe(UNCATEGORIZED_ID);
    expect(service.transactions().find((t) => t.id === 'tx_2')?.categoryId).toBe(UNCATEGORIZED_ID);
    expect(service.failedTransactionIds().has('tx_1')).toBe(true);
    expect(service.failedTransactionIds().has('tx_2')).toBe(true);
    expect(service.failedTransactionIds().has('tx_3')).toBe(false);
    expect(toastMock.error).toHaveBeenCalledTimes(1);
  });

  it('skips uploading transactions.json when a rule/category edit does not change any transaction', async () => {
    vi.useFakeTimers();
    await setupProject();

    const firstCategory = service.rules().categories[0];
    await service.updateCategoryColor(firstCategory, '#ff0000');

    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_DEBOUNCE_MS + 50);

    // Only rules.json should be checked and saved
    expect(driveMock.assertNoConflict).toHaveBeenCalledTimes(1);
    expect(driveMock.assertNoConflict).toHaveBeenCalledWith(
      TEST_FILES.rulesFileId,
      TEST_FILES.rulesModifiedTime,
      'rules',
    );
    expect(driveMock.saveJsonFile).toHaveBeenCalledTimes(1);
    expect(driveMock.saveJsonFile).toHaveBeenCalledWith(
      TEST_FILES.rulesFileId,
      expect.any(Object),
      TEST_FILES.rulesModifiedTime,
      'rules',
      true,
      false,
    );
  });

  it('preserves concurrent edits queued while an earlier flush is in flight and fails', async () => {
    await setupProject();

    const targetCat = DEFAULT_CATEGORIES[0].id;
    let rejectFirstUpload!: (err: Error) => void;

    driveMock.saveJsonFile
      .mockImplementationOnce(
        () =>
          new Promise<string>((_resolve, reject) => {
            rejectFirstUpload = reject;
          }),
      )
      .mockResolvedValueOnce('2026-12-02T10:05:00.000Z');

    // Mutation 1 on tx_1
    await service.setManualCategoryOverride('tx_1', targetCat);
    const flushPromise = service.flushPendingBackgroundSync();

    // Wait a microtask so assertNoConflict finishes and saveJsonFile #1 is in flight
    await Promise.resolve();
    await Promise.resolve();
    expect(service.isBackgroundSyncing()).toBe(true);

    // Mutation 2 on tx_3 arrives while flush #1 is still in flight
    await service.setManualCategoryOverride('tx_3', targetCat);

    // Fail flush #1 -> tx_1 reverts & turns red, while tx_3 is flushed next and succeeds
    rejectFirstUpload(new Error('Transient failure'));
    await flushPromise;

    expect(service.transactions().find((t) => t.id === 'tx_1')?.categoryId).toBe(UNCATEGORIZED_ID);
    expect(service.failedTransactionIds().has('tx_1')).toBe(true);

    expect(service.transactions().find((t) => t.id === 'tx_3')?.categoryId).toBe(targetCat);
    expect(service.failedTransactionIds().has('tx_3')).toBe(false);
    expect(toastMock.error).toHaveBeenCalledTimes(1);
    expect(toastMock.success).toHaveBeenCalledTimes(1);
  });

  it('handles DriveConflictError during background sync and reverts if dismissed', async () => {
    await setupProject();

    const targetCat = DEFAULT_CATEGORIES[0].id;
    driveMock.assertNoConflict.mockRejectedValueOnce(
      new DriveConflictError(
        'transactions',
        TEST_FILES.transactionsModifiedTime,
        '2026-12-09T12:00:00.000Z',
      ),
    );

    await service.setManualCategoryOverride('tx_1', targetCat);
    await service.flushPendingBackgroundSync();

    // Conflict modal is open; optimistic change is still visible until user chooses
    expect(service.conflict()).not.toBeNull();
    expect(driveMock.saveJsonFile).not.toHaveBeenCalled();

    // Dismissing conflict rolls back and marks tx_1 red
    service.dismissConflict();
    expect(service.conflict()).toBeNull();
    expect(service.transactions().find((t) => t.id === 'tx_1')?.categoryId).toBe(UNCATEGORIZED_ID);
    expect(service.failedTransactionIds().has('tx_1')).toBe(true);
    expect(toastMock.error).toHaveBeenCalledTimes(1);
  });
});
