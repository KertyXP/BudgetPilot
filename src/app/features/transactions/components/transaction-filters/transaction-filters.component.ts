import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FileTag, formatIsoDateFr } from '../../../../models';
import {
  AccountSummaryPill,
  SortMode,
  TransactionAdvancedFilters,
  TransactionSummary,
  ViewMode,
  parseOptionalNumber,
} from '../../transactions.models';

interface ActiveFilterChip {
  key: 'account' | 'fileTag' | 'minAmount' | 'maxAmount' | 'dateFrom' | 'dateTo';
  label: string;
  title: string;
}

@Component({
  selector: 'app-transaction-filters',
  imports: [CurrencyPipe, FormsModule],
  templateUrl: './transaction-filters.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransactionFiltersComponent {
  readonly categoryLabel = input.required<string>();
  readonly categoryColor = input.required<string>();
  readonly selectedCategory = input.required<string>();
  readonly filteredCount = input.required<number>();
  readonly summary = input.required<TransactionSummary>();
  readonly searchText = input.required<string>();
  readonly searchAllCategories = input.required<boolean>();
  readonly globalSearchMatchCount = input.required<number>();
  readonly filtersExpanded = input.required<boolean>();
  readonly viewMode = input.required<ViewMode>();
  readonly sortMode = input.required<SortMode>();
  readonly groupedCount = input.required<number>();
  readonly totalBaseCount = input.required<number>();
  readonly accountPills = input.required<AccountSummaryPill[]>();
  readonly fileTags = input.required<FileTag[]>();
  readonly filters = input.required<TransactionAdvancedFilters>();

  readonly searchTextChange = output<string>();
  readonly searchAllCategoriesChange = output<boolean>();
  readonly clearSearch = output<void>();
  readonly filtersExpandedChange = output<boolean>();
  readonly viewModeChange = output<ViewMode>();
  readonly sortModeChange = output<SortMode>();
  readonly accountFilterChange = output<string>();
  readonly fileTagFilterChange = output<string>();
  readonly minAmountChange = output<string | number | null>();
  readonly maxAmountChange = output<string | number | null>();
  readonly dateFromChange = output<string | null>();
  readonly dateToChange = output<string | null>();
  readonly resetAdvancedFilters = output<void>();
  readonly resetAllFilters = output<void>();

  readonly activeFilterChips = computed<ActiveFilterChip[]>(() => {
    const f = this.filters();
    const chips: ActiveFilterChip[] = [];

    if (f.accountIban !== 'all') {
      const pill = this.accountPills().find((p) => p.key === f.accountIban);
      const label =
        pill?.label ?? (f.accountIban === '__missing__' ? 'Unspecified account' : f.accountIban);
      chips.push({
        key: 'account',
        label: `Account: ${label}`,
        title: 'Remove account filter',
      });
    }

    if (f.fileTag !== 'all') {
      const label =
        f.fileTag === 'untagged'
          ? 'Untagged'
          : (this.fileTags().find((t) => t.id === f.fileTag)?.name ?? f.fileTag);
      chips.push({
        key: 'fileTag',
        label: `Tag: ${label}`,
        title: 'Remove tag filter',
      });
    }

    if (parseOptionalNumber(f.minAmount) !== null) {
      chips.push({
        key: 'minAmount',
        label: `Min: €${f.minAmount}`,
        title: 'Remove minimum amount',
      });
    }

    if (parseOptionalNumber(f.maxAmount) !== null) {
      chips.push({
        key: 'maxAmount',
        label: `Max: €${f.maxAmount}`,
        title: 'Remove maximum amount',
      });
    }

    if (f.dateFrom) {
      chips.push({
        key: 'dateFrom',
        label: `From: ${formatIsoDateFr(f.dateFrom)}`,
        title: 'Remove start date',
      });
    }

    if (f.dateTo) {
      chips.push({
        key: 'dateTo',
        label: `To: ${formatIsoDateFr(f.dateTo)}`,
        title: 'Remove end date',
      });
    }

    return chips;
  });

  readonly activeFilterCount = computed<number>(() => this.activeFilterChips().length);

  formatDate(isoDate: string): string {
    return formatIsoDateFr(isoDate);
  }

  dismissChip(key: ActiveFilterChip['key']): void {
    switch (key) {
      case 'account':
        this.accountFilterChange.emit('all');
        break;
      case 'fileTag':
        this.fileTagFilterChange.emit('all');
        break;
      case 'minAmount':
        this.minAmountChange.emit(null);
        break;
      case 'maxAmount':
        this.maxAmountChange.emit(null);
        break;
      case 'dateFrom':
        this.dateFromChange.emit(null);
        break;
      case 'dateTo':
        this.dateToChange.emit(null);
        break;
    }
  }
}
