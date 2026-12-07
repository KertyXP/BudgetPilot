import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ParsedCsvFileResult } from '../../../../core/services/csv-import.service';
import {
  Category,
  FileTag,
  Transaction,
  UNCATEGORIZED_ID,
  getCategoryFullLabel,
} from '../../../../models';

@Component({
  selector: 'app-csv-import-preview',
  imports: [CurrencyPipe, FormsModule],
  templateUrl: './csv-import-preview.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CsvImportPreviewComponent {
  readonly parsedResults = input.required<ParsedCsvFileResult[]>();
  readonly pendingFileTags = input.required<Record<string, string>>();
  readonly totalNewCount = input.required<number>();
  readonly totalDuplicates = input.required<number>();
  readonly previewTransactions = input.required<Transaction[]>();
  readonly fileTags = input.required<FileTag[]>();
  readonly fileTagMap = input.required<Map<string, FileTag>>();
  readonly categoryMap = input.required<Map<string, Category>>();
  readonly isSaving = input<boolean>(false);
  readonly legacyMetadataMissingCount = input<number>(0);

  readonly cancelRequested = output<void>();
  readonly confirmRequested = output<void>();
  readonly previewFileRequested = output<ParsedCsvFileResult>();
  readonly pendingTagChanged = output<{ fileName: string; tagId: string }>();

  readonly visiblePreviewRows = computed(() => {
    const catMap = this.categoryMap();
    return this.previewTransactions()
      .slice(0, 40)
      .map((tx) => {
        const cat =
          tx.categoryId && tx.categoryId !== UNCATEGORIZED_ID
            ? (catMap.get(tx.categoryId) ?? null)
            : null;
        return {
          tx,
          category: cat,
          categoryLabel: cat ? getCategoryFullLabel(tx.categoryId, catMap) : '',
        };
      });
  });

  getPendingTag(fileName: string): FileTag | null {
    const tagId = this.pendingFileTags()[fileName];
    return tagId ? (this.fileTagMap().get(tagId) ?? null) : null;
  }
}
