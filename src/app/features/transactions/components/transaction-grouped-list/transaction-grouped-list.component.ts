import { Component, input, output } from '@angular/core';
import { CurrencyPipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ParetoGroup } from '../../../../core/services/categorization-engine.service';
import {
  FileTag,
  Transaction,
  TransactionPreviewInfo,
  compareTransactionsByDateDesc,
  formatIsoDateFr,
  parseTransactionPreview,
} from '../../../../models';
import { FileTagBadgeComponent } from '../../../../shared/components/file-tag-badge/file-tag-badge.component';
import { formatIbanShort } from '../../transactions.models';

@Component({
  selector: 'app-transaction-grouped-list',
  standalone: true,
  imports: [CurrencyPipe, DecimalPipe, RouterLink, FileTagBadgeComponent],
  templateUrl: './transaction-grouped-list.component.html',
})
export class TransactionGroupedListComponent {
  readonly groups = input.required<ParetoGroup[]>();
  readonly selectedIds = input.required<Set<string>>();
  readonly expandedGroups = input.required<Set<string>>();
  readonly fileTagByTxId = input.required<Map<string, FileTag>>();
  readonly isSaving = input<boolean>(false);

  readonly toggleGroupSelection = output<ParetoGroup>();
  readonly toggleSingleTx = output<string>();
  readonly toggleExpandedGroup = output<string>();
  readonly createRule = output<Transaction[]>();
  readonly groupIban = output<Transaction[]>();
  readonly markInterAccount = output<ParetoGroup>();
  readonly openDetail = output<Transaction>();

  formatDate(isoDate: string): string {
    return formatIsoDateFr(isoDate);
  }

  formatIban(iban: string): string {
    return formatIbanShort(iban);
  }

  getPreviewInfo(tx: Transaction, redundantLabel?: string): TransactionPreviewInfo {
    return parseTransactionPreview(tx, redundantLabel);
  }

  getGroupFileTags(group: ParetoGroup): FileTag[] {
    const map = this.fileTagByTxId();
    const seen = new Map<string, FileTag>();
    for (const tx of group.transactions) {
      const tag = map.get(tx.id);
      if (tag && !seen.has(tag.id)) {
        seen.set(tag.id, tag);
      }
    }
    return Array.from(seen.values());
  }

  getSortedGroupTransactions(group: ParetoGroup): Transaction[] {
    return [...group.transactions].sort(compareTransactionsByDateDesc);
  }

  isGroupFullySelected(group: ParetoGroup): boolean {
    const ids = this.selectedIds();
    return group.transactions.length > 0 && group.transactions.every((tx) => ids.has(tx.id));
  }

  isGroupPartiallySelected(group: ParetoGroup): boolean {
    const ids = this.selectedIds();
    const selectedCount = group.transactions.filter((tx) => ids.has(tx.id)).length;
    return selectedCount > 0 && selectedCount < group.transactions.length;
  }
}
