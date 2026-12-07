import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BudgetStateService } from '../../../../core/services/budget-state.service';
import { CategorizationEngineService } from '../../../../core/services/categorization-engine.service';
import { IgnoredTransferRule, normalizeIfIban } from '../../../../models';

@Component({
  selector: 'app-transfers-settings-tab',
  imports: [FormsModule],
  templateUrl: './transfers-settings-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransfersSettingsTabComponent {
  readonly state = inject(BudgetStateService);
  private readonly engine = inject(CategorizationEngineService);

  readonly editingTransferId = signal<string | null>(null);
  readonly transferLabel = signal('');
  readonly transferSource = signal('');
  readonly transferDestination = signal('');
  readonly transferBidirectional = signal(true);

  readonly interAccountRules = computed(() => this.state.rules().ignoredTransferRules ?? []);

  /** Precomputed match counts per rule ID to avoid O(R*T) filtering on every CD cycle */
  readonly matchCountByRuleId = computed(() => {
    const txs = this.state.transactions();
    const counts = new Map<string, number>();
    for (const rule of this.interAccountRules()) {
      counts.set(
        rule.id,
        txs.filter((tx) => this.engine.matchesIgnoredTransferRule(tx, rule)).length,
      );
    }
    return counts;
  });

  readonly draftTransferMatchCount = computed(() => {
    const src = this.transferSource().trim();
    const dst = this.transferDestination().trim();
    if (!src && !dst) return 0;

    const draftRule: IgnoredTransferRule = {
      id: '__draft__',
      source: src || undefined,
      destination: dst || undefined,
      bidirectional: this.transferBidirectional(),
      enabled: true,
    };

    return this.state
      .transactions()
      .filter((tx) => this.engine.matchesIgnoredTransferRule(tx, draftRule)).length;
  });

  fillOwnAccount(iban: string): void {
    if (!this.transferSource().trim()) {
      this.transferSource.set(iban);
    } else if (!this.transferDestination().trim()) {
      this.transferDestination.set(iban);
    } else {
      this.transferSource.set(iban);
    }
  }

  startEditTransfer(rule: IgnoredTransferRule): void {
    this.editingTransferId.set(rule.id);
    this.transferLabel.set(rule.label ?? '');
    this.transferSource.set(rule.source ?? '');
    this.transferDestination.set(rule.destination ?? '');
    this.transferBidirectional.set(rule.bidirectional ?? true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  cancelEditTransfer(): void {
    this.editingTransferId.set(null);
    this.transferLabel.set('');
    this.transferSource.set('');
    this.transferDestination.set('');
    this.transferBidirectional.set(true);
  }

  async saveTransferRule(): Promise<void> {
    const rawSource = this.transferSource().trim();
    const rawDestination = this.transferDestination().trim();
    if (!rawSource && !rawDestination) return;

    const source = rawSource ? normalizeIfIban(rawSource) : undefined;
    const destination = rawDestination ? normalizeIfIban(rawDestination) : undefined;
    const label = this.transferLabel().trim() || undefined;
    const bidirectional = this.transferBidirectional();

    const current = this.state.rules();
    const existingList = current.ignoredTransferRules ?? [];
    const editId = this.editingTransferId();

    const updatedList: IgnoredTransferRule[] = editId
      ? existingList.map((r) =>
          r.id === editId ? { ...r, label, source, destination, bidirectional } : r,
        )
      : [
          {
            id: this.state.generateId('ign'),
            label,
            source,
            destination,
            bidirectional,
            enabled: true,
          },
          ...existingList,
        ];

    const ok = await this.state.updateRulesAndRecategorize(
      { ...current, ignoredTransferRules: updatedList },
      editId ? 'Inter-account rule updated.' : 'Inter-account rule added.',
    );

    if (ok) {
      this.cancelEditTransfer();
    }
  }

  async toggleTransferRule(rule: IgnoredTransferRule): Promise<void> {
    const current = this.state.rules();
    const nextEnabled = rule.enabled === false;
    const updatedList = (current.ignoredTransferRules ?? []).map((r) =>
      r.id === rule.id ? { ...r, enabled: nextEnabled } : r,
    );

    await this.state.updateRulesAndRecategorize(
      { ...current, ignoredTransferRules: updatedList },
      nextEnabled ? 'Inter-account rule re-enabled.' : 'Inter-account rule paused.',
    );
  }

  async deleteTransferRule(id: string): Promise<void> {
    const current = this.state.rules();
    const updatedList = (current.ignoredTransferRules ?? []).filter((r) => r.id !== id);
    await this.state.updateRulesAndRecategorize(
      { ...current, ignoredTransferRules: updatedList },
      'Inter-account rule deleted.',
    );
    if (this.editingTransferId() === id) {
      this.cancelEditTransfer();
    }
  }
}
