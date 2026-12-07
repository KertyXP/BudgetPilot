import { ChangeDetectionStrategy, Component, input, linkedSignal, output } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FlatCategoryOption } from '../../../../models';
import { SelectionSummary } from '../../transactions.models';

@Component({
  selector: 'app-transaction-selection-bar',
  imports: [CurrencyPipe, FormsModule],
  templateUrl: './transaction-selection-bar.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransactionSelectionBarComponent {
  readonly selectedCount = input.required<number>();
  readonly summary = input.required<SelectionSummary>();
  readonly categoryOptions = input.required<FlatCategoryOption[]>();
  readonly isSaving = input<boolean>(false);

  readonly quickManualBatchRequested = output<string>();
  readonly groupIbanRequested = output<void>();
  readonly createRulesRequested = output<void>();
  readonly clearRequested = output<void>();

  /** Automatically resets to empty string whenever selection is cleared */
  readonly quickManualCategoryId = linkedSignal<number, string>({
    source: this.selectedCount,
    computation: (count, previous) => (count === 0 ? '' : (previous?.value ?? '')),
  });

  onApplyQuickManual(): void {
    const categoryId = this.quickManualCategoryId();
    if (!categoryId) return;
    this.quickManualBatchRequested.emit(categoryId);
  }
}
