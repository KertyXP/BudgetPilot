import { Component, computed, input, output } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { FileTag, Transaction, formatIsoDateFr, parseTransactionPreview } from '../../../../models';
import { FileTagBadgeComponent } from '../../../../shared/components/file-tag-badge/file-tag-badge.component';

@Component({
  selector: 'app-dashboard-interaccount-list',
  standalone: true,
  imports: [CurrencyPipe, RouterLink, FileTagBadgeComponent],
  templateUrl: './dashboard-interaccount-list.component.html',
})
export class DashboardInteraccountListComponent {
  readonly transactions = input.required<Transaction[]>();
  readonly selectedGroup = input<string | null>(null);
  readonly fileTagByTxId = input.required<Map<string, FileTag>>();
  readonly groupLabelByTxId = input.required<Map<string, string>>();
  readonly maxItems = input<number>(50);

  readonly transactionSelected = output<Transaction>();

  readonly visibleTransactions = computed(() => this.transactions().slice(0, this.maxItems()));

  formatDate(isoDate: string): string {
    return formatIsoDateFr(isoDate);
  }

  getPreview(tx: Transaction) {
    return parseTransactionPreview(tx);
  }
}
