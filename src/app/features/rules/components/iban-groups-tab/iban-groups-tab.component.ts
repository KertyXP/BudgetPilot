import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { BudgetStateService } from '../../../../core/services/budget-state.service';
import { IbanGroup, formatIban, normalizeIban } from '../../../../models';
import { IbanFormatPipe } from '../../../../shared/pipes';
import { IbanGroupStatRow } from '../../rules.models';

@Component({
  selector: 'app-iban-groups-tab',
  imports: [CurrencyPipe, FormsModule, RouterLink, IbanFormatPipe],
  templateUrl: './iban-groups-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IbanGroupsTabComponent {
  readonly state = inject(BudgetStateService);

  readonly newGroupName = signal('');
  readonly newGroupIbans = signal('');
  readonly renamingGroupId = signal<string | null>(null);
  readonly renameGroupName = signal('');
  readonly addIbanInputs = signal<Record<string, string>>({});

  readonly ibanGroupRows = computed<IbanGroupStatRow[]>(() => {
    const active = this.state.activeTransactions();
    return [...this.state.ibanGroups()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((group) => {
        const ibanSet = new Set(group.ibans.map((i) => normalizeIban(i)).filter(Boolean));
        let txCount = 0;
        let totalSigned = 0;
        for (const tx of active) {
          const norm = normalizeIban(tx.counterpartyIban);
          if (norm && ibanSet.has(norm)) {
            txCount++;
            totalSigned += tx.amount;
          }
        }
        return { group, txCount, totalSigned };
      });
  });

  setAddIbanInput(groupId: string, value: string): void {
    this.addIbanInputs.update((prev) => ({ ...prev, [groupId]: value }));
  }

  async createIbanGroup(): Promise<void> {
    const name = this.newGroupName().trim();
    const ibans = this.newGroupIbans()
      .split(/[,;\n]+/)
      .map((part) => normalizeIban(part))
      .filter(Boolean);
    if (!name || ibans.length === 0) return;

    const created = await this.state.assignIbansToGroup({ ibans, newGroupName: name });
    if (created) {
      this.newGroupName.set('');
      this.newGroupIbans.set('');
    }
  }

  async addIbanToGroup(groupId: string): Promise<void> {
    const raw = (this.addIbanInputs()[groupId] ?? '').trim();
    const iban = normalizeIban(raw);
    if (!iban) return;

    const updated = await this.state.assignIbansToGroup({ ibans: [iban], groupId });
    if (updated) {
      this.setAddIbanInput(groupId, '');
    }
  }

  startRenameGroup(group: IbanGroup): void {
    this.renamingGroupId.set(group.id);
    this.renameGroupName.set(group.name);
  }

  cancelRenameGroup(): void {
    this.renamingGroupId.set(null);
    this.renameGroupName.set('');
  }

  async saveRenameGroup(groupId: string): Promise<void> {
    const ok = await this.state.renameIbanGroup(groupId, this.renameGroupName());
    if (ok) {
      this.cancelRenameGroup();
    }
  }

  async removeIbanFromGroup(group: IbanGroup, iban: string): Promise<void> {
    const msg =
      group.ibans.length <= 1
        ? `Removing the last IBAN will delete the group "${group.name}". Continue?`
        : `Remove ${formatIban(iban)} from group "${group.name}"?`;
    if (!window.confirm(msg)) return;
    await this.state.removeIbanFromGroup(group.id, iban);
  }

  async deleteIbanGroup(group: IbanGroup): Promise<void> {
    if (!window.confirm(`Delete IBAN group "${group.name}"?`)) return;
    await this.state.deleteIbanGroup(group.id);
  }
}
