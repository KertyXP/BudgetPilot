import { Component, effect, input, output, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FlatCategoryOption } from '../../../../models';
import { SelectionSummary } from '../../transactions.models';

@Component({
  selector: 'app-transaction-selection-bar',
  standalone: true,
  imports: [CurrencyPipe, FormsModule],
  templateUrl: './transaction-selection-bar.component.html',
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

  readonly quickManualCategoryId = signal<string>('');

  constructor() {
    effect(() => {
      if (this.selectedCount() === 0) {
        this.quickManualCategoryId.set('');
      }
    });
  }

  onApplyQuickManual(): void {
    const categoryId = this.quickManualCategoryId();
    if (!categoryId) return;
    this.quickManualBatchRequested.emit(categoryId);
  }
}
