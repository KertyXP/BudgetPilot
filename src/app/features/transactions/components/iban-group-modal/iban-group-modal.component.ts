import { Component, HostListener, OnInit, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  normalizeIban,
  normalizeSearchText,
  toCleanMerchantName,
} from '../../../../core/services/categorization-engine.service';
import { IbanGroup, Transaction } from '../../../../models';
import { ModalDialogComponent } from '../../../../shared/components/modal-dialog/modal-dialog.component';
import {
  IbanGroupModalMode,
  IbanGroupSubmitEvent,
  SelectedIbanPreview,
  buildIbanGroupMap,
  formatIbanShort,
} from '../../transactions.models';

@Component({
  selector: 'app-iban-group-modal',
  standalone: true,
  imports: [FormsModule, RouterLink, ModalDialogComponent],
  templateUrl: './iban-group-modal.component.html',
})
export class IbanGroupModalComponent implements OnInit {
  readonly sourceTransactions = input.required<Transaction[]>();
  readonly ibanGroups = input.required<IbanGroup[]>();
  readonly isSaving = input<boolean>(false);

  readonly closed = output<void>();
  readonly submitted = output<IbanGroupSubmitEvent>();

  readonly mode = signal<IbanGroupModalMode>('new');
  readonly selectedGroupId = signal<string>('');
  readonly newGroupName = signal<string>('');
  readonly searchText = signal<string>('');

  readonly groupByIban = computed<Map<string, IbanGroup>>(() =>
    buildIbanGroupMap(this.ibanGroups()),
  );

  readonly preview = computed<SelectedIbanPreview[]>(() => {
    const byIban = new Map<string, { label: string; txCount: number }>();
    for (const tx of this.sourceTransactions()) {
      const iban = normalizeIban(tx.counterpartyIban);
      if (!iban) continue;
      const existing = byIban.get(iban);
      if (existing) {
        existing.txCount++;
      } else {
        byIban.set(iban, {
          label: tx.merchantName?.trim() || tx.counterpartyName?.trim() || iban,
          txCount: 1,
        });
      }
    }

    const groupMap = this.groupByIban();
    return Array.from(byIban.entries()).map(([iban, info]) => ({
      iban,
      label: info.label,
      txCount: info.txCount,
      currentGroup: groupMap.get(iban) ?? null,
    }));
  });

  readonly noIbanCount = computed(
    () => this.sourceTransactions().filter((tx) => !normalizeIban(tx.counterpartyIban)).length,
  );

  readonly filteredExistingGroups = computed<IbanGroup[]>(() => {
    const q = normalizeSearchText(this.searchText());
    const list = [...this.ibanGroups()].sort((a, b) => a.name.localeCompare(b.name));
    if (!q) return list;
    return list.filter(
      (g) =>
        normalizeSearchText(g.name).includes(q) ||
        g.ibans.some((i) => normalizeSearchText(i).includes(q)),
    );
  });

  readonly canSubmit = computed<boolean>(() => {
    if (this.preview().length === 0) return false;
    if (this.mode() === 'new') {
      return Boolean(this.newGroupName().trim());
    }
    return Boolean(
      this.selectedGroupId() && this.ibanGroups().some((g) => g.id === this.selectedGroupId()),
    );
  });

  ngOnInit(): void {
    const withIban = this.sourceTransactions().filter((tx) =>
      Boolean(normalizeIban(tx.counterpartyIban)),
    );
    const groupMap = this.groupByIban();
    const existingMatchedGroup = withIban
      .map((tx) => groupMap.get(normalizeIban(tx.counterpartyIban)))
      .find((g): g is IbanGroup => Boolean(g));

    const firstTx = withIban[0];
    const suggestedName = firstTx
      ? toCleanMerchantName(firstTx.merchantName || firstTx.counterpartyName || '') ||
        firstTx.merchantName?.trim() ||
        firstTx.counterpartyName?.trim() ||
        ''
      : '';
    this.newGroupName.set(suggestedName);

    if (existingMatchedGroup) {
      this.mode.set('existing');
      this.selectedGroupId.set(existingMatchedGroup.id);
    } else if (this.ibanGroups().length > 0) {
      this.mode.set('new');
      this.selectedGroupId.set(this.ibanGroups()[0].id);
    } else {
      this.mode.set('new');
      this.selectedGroupId.set('');
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closed.emit();
  }

  formatIban(iban: string): string {
    return formatIbanShort(iban);
  }

  selectExistingGroup(groupId: string): void {
    this.selectedGroupId.set(groupId);
    this.mode.set('existing');
  }

  submit(): void {
    if (!this.canSubmit()) return;
    const ibans = this.preview().map((p) => p.iban);
    if (ibans.length === 0) return;

    const processedTxIds = this.sourceTransactions().map((tx) => tx.id);
    if (this.mode() === 'existing') {
      this.submitted.emit({
        ibans,
        groupId: this.selectedGroupId(),
        processedTxIds,
      });
    } else {
      this.submitted.emit({
        ibans,
        newGroupName: this.newGroupName().trim(),
        processedTxIds,
      });
    }
  }
}
