import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CsvImportService, CsvPreviewTable } from '../../../../core/services/csv-import.service';
import { ToastService } from '../../../../core/services/toast.service';
import { FileTagBadgeComponent } from '../../../../shared/components/file-tag-badge/file-tag-badge.component';
import { ModalDialogComponent } from '../../../../shared/components/modal-dialog/modal-dialog.component';
import { FilePreviewModalState } from '../../import-csv.models';

@Component({
  selector: 'app-csv-file-preview-modal',
  imports: [FormsModule, FileTagBadgeComponent, ModalDialogComponent],
  templateUrl: './csv-file-preview-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CsvFilePreviewModalComponent {
  private readonly csvImport = inject(CsvImportService);
  private readonly toast = inject(ToastService);

  readonly modal = input<FilePreviewModalState | null>(null);
  readonly closed = output<void>();

  readonly viewMode = signal<'table' | 'raw'>('table');
  readonly searchQuery = signal('');
  readonly rowLimit = signal(200);

  constructor() {
    effect(() => {
      const m = this.modal();
      if (m) {
        this.viewMode.set('table');
        this.searchQuery.set('');
        this.rowLimit.set(200);
      }
    });
  }

  readonly parsedTable = computed<CsvPreviewTable>(() => {
    const m = this.modal();
    if (!m || m.isLoading || m.error || !m.rawText) {
      return { headers: [], rows: [] };
    }
    return this.csvImport.parseCsvPreviewTable(m.rawText);
  });

  readonly filteredRows = computed(() => {
    const table = this.parsedTable();
    const query = this.searchQuery().trim().toLowerCase();
    if (!query) return table.rows;
    return table.rows.filter((row) => row.cells.some((c) => c.toLowerCase().includes(query)));
  });

  readonly visibleRows = computed(() => this.filteredRows().slice(0, this.rowLimit()));

  onSearchChange(value: string): void {
    this.searchQuery.set(value);
    this.rowLimit.set(200);
  }

  async copyContent(): Promise<void> {
    const raw = this.modal()?.rawText;
    if (!raw) return;
    try {
      await navigator.clipboard.writeText(raw);
      this.toast.success('Copied', 'CSV contents copied to clipboard.');
    } catch {
      this.toast.error('Copy Failed', 'Your browser blocked clipboard access.');
    }
  }
}
