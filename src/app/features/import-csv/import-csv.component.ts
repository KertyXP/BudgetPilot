import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { GoogleDriveService } from '../../core/drive/google-drive.service';
import { BudgetStateService } from '../../core/services/budget-state.service';
import { CategorizationEngineService } from '../../core/services/categorization-engine.service';
import { CsvImportService, ParsedCsvFileResult } from '../../core/services/csv-import.service';
import { ToastService } from '../../core/services/toast.service';
import { ParsedArchiveInput } from '../../core/services/transaction-reconciliation.service';
import {
  DriveFileMetadata,
  FileTag,
  Transaction,
  compareTransactionsByDateDesc,
} from '../../models';
import { CsvArchivesSectionComponent } from './components/csv-archives-section/csv-archives-section.component';
import { CsvDropZoneComponent } from './components/csv-drop-zone/csv-drop-zone.component';
import { CsvFilePreviewModalComponent } from './components/csv-file-preview-modal/csv-file-preview-modal.component';
import { CsvImportPreviewComponent } from './components/csv-import-preview/csv-import-preview.component';
import { FilePreviewModalState, ImportSummary } from './import-csv.models';

@Component({
  selector: 'app-import-csv',
  imports: [
    RouterLink,
    CsvDropZoneComponent,
    CsvImportPreviewComponent,
    CsvArchivesSectionComponent,
    CsvFilePreviewModalComponent,
  ],
  templateUrl: './import-csv.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportCsvComponent implements OnInit {
  readonly state = inject(BudgetStateService);
  private readonly csvImport = inject(CsvImportService);
  private readonly engine = inject(CategorizationEngineService);
  private readonly drive = inject(GoogleDriveService);
  private readonly toast = inject(ToastService);

  readonly parsedResults = signal<ParsedCsvFileResult[]>([]);
  readonly pendingFileTags = signal<Record<string, string>>({});
  readonly lastImportSummary = signal<ImportSummary | null>(null);
  readonly rawArchives = signal<DriveFileMetadata[]>([]);
  readonly isLoadingArchives = signal(false);
  readonly reimportingFileId = signal<string | null>(null);
  readonly isSyncingArchives = signal(false);
  readonly filePreviewModal = signal<FilePreviewModalState | null>(null);

  private readonly rawContentCache = new Map<string, string>();

  readonly totalNewTransactions = computed<Transaction[]>(() => {
    const seen = new Set<string>();
    const list: Transaction[] = [];
    for (const res of this.parsedResults()) {
      for (const tx of res.newTransactions) {
        if (!seen.has(tx.id)) {
          seen.add(tx.id);
          list.push(tx);
        }
      }
    }
    return list;
  });

  readonly previewTransactions = computed<Transaction[]>(() =>
    this.engine
      .categorizeAll(this.totalNewTransactions(), this.state.rules())
      .sort(compareTransactionsByDateDesc),
  );

  readonly totalDuplicates = computed(() => {
    const sumFileDuplicates = this.parsedResults().reduce((acc, r) => acc + r.duplicateCount, 0);
    const sumFileNew = this.parsedResults().reduce((acc, r) => acc + r.newTransactions.length, 0);
    const crossFileDuplicates = sumFileNew - this.totalNewTransactions().length;
    return sumFileDuplicates + Math.max(0, crossFileDuplicates);
  });

  ngOnInit(): void {
    void this.loadRawArchives();
  }

  async processFiles(files: File[]): Promise<void> {
    this.lastImportSummary.set(null);
    const existingTransactions = this.state.transactions();
    const results: ParsedCsvFileResult[] = [];

    for (const file of files) {
      try {
        results.push(await this.csvImport.parseFortisCsvFile(file, existingTransactions));
      } catch (err) {
        this.toast.error(
          'Unrecognized CSV File',
          this.errorMessage(err, `Read error on ${file.name}`),
        );
      }
    }

    if (results.length > 0) {
      this.parsedResults.set(results);
      this.pendingFileTags.set({});
    }
  }

  setPendingFileTag(fileName: string, tagId: string): void {
    this.pendingFileTags.update((prev) => {
      const next = { ...prev };
      if (tagId) next[fileName] = tagId;
      else delete next[fileName];
      return next;
    });
  }

  clearPreview(): void {
    this.parsedResults.set([]);
    this.pendingFileTags.set({});
  }

  async confirmImport(): Promise<void> {
    const newTxs = this.totalNewTransactions();
    const allParsed = this.parsedResults().flatMap((r) => r.parsedTransactions);
    const pendingTags = this.pendingFileTags();
    const rawFiles = this.parsedResults().map((r) => ({
      fileName: r.fileName,
      rawText: r.rawText,
      tagId: pendingTags[r.fileName] || undefined,
      accountIbans: this.extractUniqueAccountIbans(r.parsedTransactions),
      transactionIds: r.parsedTransactions.map((tx) => tx.id),
    }));

    const result = await this.state.commitImportedTransactions(
      newTxs,
      rawFiles,
      this.totalDuplicates(),
      false,
      allParsed,
    );

    if (result) {
      this.lastImportSummary.set(result);
      this.clearPreview();
      await this.loadRawArchives();
    }
  }

  async loadRawArchives(): Promise<void> {
    const folderId = this.state.projectFiles()?.rawExportsFolderId;
    if (!folderId) return;
    this.isLoadingArchives.set(true);
    try {
      this.rawArchives.set(await this.drive.listRawExports(folderId));
    } catch {
      // non-critical archive list failure
    } finally {
      this.isLoadingArchives.set(false);
    }
  }

  async reimportArchive(file: DriveFileMetadata): Promise<void> {
    this.reimportingFileId.set(file.id);
    try {
      const text = await this.getArchiveContent(file.id);
      const parsed = await this.csvImport.parseFortisCsvText(
        text,
        file.name,
        'UTF-8',
        this.state.transactions(),
      );

      const result = await this.state.commitImportedTransactions(
        parsed.newTransactions,
        [
          {
            fileName: file.name,
            rawText: parsed.rawText,
            tagId: this.state.importedFileTags()[file.id],
            archiveFileId: file.id,
            accountIbans: this.extractUniqueAccountIbans(parsed.parsedTransactions),
            transactionIds: parsed.parsedTransactions.map((tx) => tx.id),
          },
        ],
        parsed.duplicateCount,
        false,
        parsed.parsedTransactions,
      );

      if (result) {
        if (result.imported === 0 && result.enriched === 0) {
          this.toast.info(
            'Already Up to Date',
            `All transactions from "${file.name}" (${result.duplicates}) are already imported and linked.`,
          );
        } else {
          this.lastImportSummary.set(result);
        }
      }
    } catch (err) {
      this.toast.error('Re-import Failed', this.errorMessage(err, `Unable to re-import "${file.name}".`));
    } finally {
      this.reimportingFileId.set(null);
    }
  }

  async syncAllArchives(): Promise<void> {
    const archives = this.rawArchives();
    if (archives.length === 0) return;

    this.isSyncingArchives.set(true);
    try {
      const parsedArchives: ParsedArchiveInput[] = [];
      let skippedErrors = 0;

      for (const file of archives) {
        try {
          const text = await this.getArchiveContent(file.id);
          const parsed = await this.csvImport.parseFortisCsvText(
            text,
            file.name,
            'UTF-8',
            new Set<string>(),
          );
          parsedArchives.push({
            archiveFileId: file.id,
            fileName: file.name,
            tagId: this.state.importedFileTags()[file.id],
            transactions: parsed.newTransactions,
          });
        } catch (fileErr) {
          skippedErrors++;
          this.toast.error(`Archive skipped: ${file.name}`, this.errorMessage(fileErr, 'read error'));
        }
      }

      if (parsedArchives.length === 0) {
        if (skippedErrors === 0) {
          this.toast.info('Sync', 'No CSV archives to sync.');
        }
        return;
      }

      const result = await this.state.rebuildTransactionsFromArchives(parsedArchives);
      if (result) {
        this.lastImportSummary.set({
          imported: result.added,
          duplicates: result.removedDuplicates,
          enriched: result.total,
        });
      }
    } catch (err) {
      this.toast.error('Sync Failed', this.errorMessage(err, 'Failed to sync CSV archives.'));
    } finally {
      this.isSyncingArchives.set(false);
    }
  }

  async createTag(name: string, color: string): Promise<void> {
    const currentTags = this.state.fileTags();
    if (currentTags.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
      this.toast.error('Tag Already Exists', `A tag named "${name}" already exists.`);
      return;
    }

    const newTag: FileTag = {
      id: this.state.generateId('ftag'),
      name,
      color: color || '#6366f1',
    };

    await this.state.updateFileTags(
      [...currentTags, newTag],
      { ...this.state.importedFileTags() },
      { ...this.state.accountFileTags() },
      `Tag "${name}" created.`,
    );
  }

  async deleteTag(tag: FileTag): Promise<void> {
    const remainingTags = this.state.fileTags().filter((t) => t.id !== tag.id);
    const cleanedFileMap: Record<string, string> = {};
    for (const [fileId, tagId] of Object.entries(this.state.importedFileTags())) {
      if (tagId !== tag.id) cleanedFileMap[fileId] = tagId;
    }
    const cleanedAccountMap: Record<string, string> = {};
    for (const [iban, tagId] of Object.entries(this.state.accountFileTags())) {
      if (tagId !== tag.id) cleanedAccountMap[iban] = tagId;
    }

    await this.state.updateFileTags(
      remainingTags,
      cleanedFileMap,
      cleanedAccountMap,
      `Tag "${tag.name}" deleted.`,
    );
  }

  async assignArchiveTag(fileId: string, tagId: string): Promise<void> {
    const updatedMap: Record<string, string> = { ...this.state.importedFileTags() };
    const updatedAccountMap: Record<string, string> = { ...this.state.accountFileTags() };
    const previousTagId = updatedMap[fileId];

    if (tagId) updatedMap[fileId] = tagId;
    else delete updatedMap[fileId];

    try {
      const text = await this.getArchiveContent(fileId);
      const ibans = this.csvImport.extractAccountIbansFromCsvText(text);
      for (const iban of ibans) {
        if (tagId) updatedAccountMap[iban] = tagId;
        else if (updatedAccountMap[iban] === previousTagId) delete updatedAccountMap[iban];
      }
    } catch {
      // Non-blocking: direct mapping by fileId is still saved
    }

    await this.state.updateFileTags(this.state.fileTags(), updatedMap, updatedAccountMap);
  }

  openLocalPreview(res: ParsedCsvFileResult): void {
    const tagId = this.pendingFileTags()[res.fileName];
    this.filePreviewModal.set({
      title: res.fileName,
      tag: tagId ? (this.state.fileTagMap().get(tagId) ?? null) : null,
      rawText: res.rawText,
      isLoading: false,
    });
  }

  async openArchivePreview(file: DriveFileMetadata): Promise<void> {
    const tagId = this.state.importedFileTags()[file.id];
    const tag = tagId ? (this.state.fileTagMap().get(tagId) ?? null) : null;
    const cached = this.rawContentCache.get(file.id);

    if (cached !== undefined) {
      this.filePreviewModal.set({
        title: file.name,
        fileId: file.id,
        tag,
        rawText: cached,
        isLoading: false,
      });
      return;
    }

    this.filePreviewModal.set({
      title: file.name,
      fileId: file.id,
      tag,
      rawText: '',
      isLoading: true,
    });

    try {
      const text = await this.getArchiveContent(file.id);
      if (this.filePreviewModal()?.fileId === file.id) {
        this.filePreviewModal.set({
          title: file.name,
          fileId: file.id,
          tag,
          rawText: text,
          isLoading: false,
        });
      }
    } catch (err) {
      if (this.filePreviewModal()?.fileId === file.id) {
        this.filePreviewModal.set({
          title: file.name,
          fileId: file.id,
          tag,
          rawText: '',
          isLoading: false,
          error: this.errorMessage(err, 'Unable to download file contents.'),
        });
      }
    }
  }

  closeFilePreview(): void {
    this.filePreviewModal.set(null);
  }

  private async getArchiveContent(fileId: string): Promise<string> {
    const cached = this.rawContentCache.get(fileId);
    if (cached !== undefined) return cached;
    const text = await this.drive.downloadFileText(fileId);
    this.rawContentCache.set(fileId, text);
    return text;
  }

  private extractUniqueAccountIbans(transactions: readonly Transaction[]): string[] {
    return Array.from(
      new Set(transactions.map((tx) => tx.accountIban).filter((v): v is string => Boolean(v))),
    );
  }

  private errorMessage(err: unknown, fallback: string): string {
    return err instanceof Error ? err.message : fallback;
  }
}
