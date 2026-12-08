import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { BudgetStateService } from '../../core/services/budget-state.service';
import { CategorizationEngineService } from '../../core/services/categorization-engine.service';
import { ToastService } from '../../core/services/toast.service';
import { Transaction, UNCATEGORIZED_ID, normalizeIban } from '../../models';
import { IbanFormatPipe, IsoDateFrPipe, TxPreviewPipe } from '../pipes';
import { FileTagBadgeComponent } from './file-tag-badge/file-tag-badge.component';
import { ModalDialogComponent } from './modal-dialog/modal-dialog.component';

@Component({
  selector: 'app-transaction-detail-modal',
  imports: [
    CurrencyPipe,
    FormsModule,
    FileTagBadgeComponent,
    ModalDialogComponent,
    IbanFormatPipe,
    IsoDateFrPipe,
    TxPreviewPipe,
  ],
  templateUrl: './transaction-detail-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransactionDetailModalComponent {
  readonly state = inject(BudgetStateService);
  private readonly engine = inject(CategorizationEngineService);
  private readonly toast = inject(ToastService);

  readonly transaction = input<Transaction | null>(null);
  readonly showRuleAction = input<boolean>(false);
  readonly showGroupAction = input<boolean>(false);

  readonly closed = output<void>();
  readonly createRuleRequested = output<Transaction>();
  readonly groupIbanRequested = output<Transaction>();

  readonly UNCATEGORIZED_ID = UNCATEGORIZED_ID;
  readonly normalizeIban = normalizeIban;

  /** Always returns the freshest version of the transaction from state (e.g., after a category change) */
  readonly liveTransaction = computed<Transaction | null>(() => {
    const inputTx = this.transaction();
    if (!inputTx) return null;
    return this.state.transactions().find((t) => t.id === inputTx.id) ?? inputTx;
  });

  readonly txFileTag = computed(() => {
    const tx = this.liveTransaction();
    return tx ? this.state.getTransactionFileTag(tx) : null;
  });

  readonly txIbanGroup = computed(() => {
    const tx = this.liveTransaction();
    return tx ? this.state.getIbanGroupForIban(tx.counterpartyIban) : null;
  });

  readonly txCategoryColor = computed(() => {
    const catId = this.liveTransaction()?.categoryId;
    if (!catId || catId === UNCATEGORIZED_ID) return '#f59e0b';
    return this.state.getCategoryColor(catId, '#94a3b8');
  });

  readonly categorizationSource = computed(() => {
    const tx = this.liveTransaction();
    if (!tx) return '';
    return this.engine.explainCategorization(tx, this.state.rules(), this.state.categoryMap());
  });

  readonly isSaveFailed = computed(() => {
    const tx = this.liveTransaction();
    if (!tx || !this.state.failedTransactionIds) return false;
    return this.state.failedTransactionIds().has(tx.id);
  });

  async onCategoryChange(tx: Transaction, categoryId: string): Promise<void> {
    await this.state.setManualCategoryOverride(
      tx.id,
      categoryId === UNCATEGORIZED_ID ? null : categoryId,
    );
  }

  async copyText(value: string, label: string): Promise<void> {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      this.toast.info('Copied', `${label} copied to clipboard.`);
    } catch {
      this.toast.error('Copy Failed', 'Your browser blocked clipboard access.');
    }
  }
}
