import { Component, input, output } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { normalizeIban } from '../../../../core/services/categorization-engine.service';
import {
  Category,
  FileTag,
  FlatCategoryOption,
  IbanGroup,
  Transaction,
  TransactionPreviewInfo,
  UNCATEGORIZED_ID,
  formatIsoDateFr,
  getCategoryEffectiveColor,
  parseTransactionPreview,
} from '../../../../models';
import { FileTagBadgeComponent } from '../../../../shared/components/file-tag-badge/file-tag-badge.component';
import {
  InlineCategoryOverrideEvent,
  RowCheckboxClickEvent,
  formatIbanShort,
} from '../../transactions.models';

@Component({
  selector: 'app-transaction-list',
  standalone: true,
  imports: [CurrencyPipe, FormsModule, FileTagBadgeComponent],
  templateUrl: './transaction-list.component.html',
})
export class TransactionListComponent {
  readonly UNCATEGORIZED_ID = UNCATEGORIZED_ID;

  readonly transactions = input.required<Transaction[]>();
  readonly totalCount = input.required<number>();
  readonly pageSize = input.required<number>();
  readonly selectedIds = input.required<Set<string>>();
  readonly categoryOptions = input.required<FlatCategoryOption[]>();
  readonly categoryMap = input.required<Map<string, Category>>();
  readonly fileTagByTxId = input.required<Map<string, FileTag>>();
  readonly ibanGroupByIban = input.required<Map<string, IbanGroup>>();
  readonly isSaving = input<boolean>(false);

  readonly rowCheckboxClick = output<RowCheckboxClickEvent>();
  readonly searchByIban = output<string>();
  readonly searchByIbanGroup = output<IbanGroup>();
  readonly categoryOverride = output<InlineCategoryOverrideEvent>();
  readonly openDetail = output<Transaction>();
  readonly createRule = output<Transaction>();
  readonly showMore = output<void>();
  readonly showAll = output<void>();

  formatDate(isoDate: string): string {
    return formatIsoDateFr(isoDate);
  }

  formatIban(iban: string): string {
    return formatIbanShort(iban);
  }

  getPreviewInfo(tx: Transaction): TransactionPreviewInfo {
    return parseTransactionPreview(tx);
  }

  getIbanGroup(iban?: string | null): IbanGroup | null {
    const norm = normalizeIban(iban);
    return norm ? (this.ibanGroupByIban().get(norm) ?? null) : null;
  }

  categoryColor(categoryId?: string): string {
    if (!categoryId || categoryId === UNCATEGORIZED_ID) return '#f59e0b';
    return getCategoryEffectiveColor(categoryId, this.categoryMap(), '#94a3b8');
  }

  onCheckboxClick(txId: string, rowIndex: number, event: MouseEvent): void {
    this.rowCheckboxClick.emit({ txId, rowIndex, shiftKey: event.shiftKey });
  }
}
