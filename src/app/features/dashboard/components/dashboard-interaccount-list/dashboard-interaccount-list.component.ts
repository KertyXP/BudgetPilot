import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { FileTag, Transaction } from '../../../../models';
import { FileTagBadgeComponent } from '../../../../shared/components/file-tag-badge/file-tag-badge.component';
import { IsoDateFrPipe, TxPreviewPipe } from '../../../../shared/pipes';

@Component({
  selector: 'app-dashboard-interaccount-list',
  imports: [CurrencyPipe, RouterLink, FileTagBadgeComponent, IsoDateFrPipe, TxPreviewPipe],
  templateUrl: './dashboard-interaccount-list.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardInteraccountListComponent {
  readonly transactions = input.required<Transaction[]>();
  readonly selectedGroup = input<string | null>(null);
  readonly fileTagByTxId = input.required<Map<string, FileTag>>();
  readonly groupLabelByTxId = input.required<Map<string, string>>();
  readonly maxItems = input<number>(50);

  readonly transactionSelected = output<Transaction>();

  readonly visibleTransactions = computed(() => this.transactions().slice(0, this.maxItems()));
}
