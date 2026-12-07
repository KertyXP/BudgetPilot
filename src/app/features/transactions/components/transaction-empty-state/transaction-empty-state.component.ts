import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { UNCATEGORIZED_ID } from '../../../../models';

@Component({
  selector: 'app-transaction-empty-state',
  imports: [RouterLink],
  templateUrl: './transaction-empty-state.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransactionEmptyStateComponent {
  readonly UNCATEGORIZED_ID = UNCATEGORIZED_ID;

  readonly selectedCategory = input.required<string>();
  readonly searchText = input.required<string>();
  readonly searchAllCategories = input.required<boolean>();
  readonly globalSearchMatchCount = input.required<number>();
  readonly hasActiveAdvancedFilters = input.required<boolean>();

  readonly viewAllRequested = output<void>();
  readonly searchAllCategoriesRequested = output<void>();
  readonly resetFiltersRequested = output<void>();
}
