import { Injectable, inject } from '@angular/core';
import { RulesConfig, normalizeRulesConfig } from '../../models';
import { BudgetStateService } from './budget-state.service';
import { ToastService } from './toast.service';

/**
 * Shared service for exporting and importing `rules.json` backups
 * across the Rules and Settings screens.
 */
@Injectable({ providedIn: 'root' })
export class RulesBackupService {
  private readonly state = inject(BudgetStateService);
  private readonly toast = inject(ToastService);

  exportRulesJson(): void {
    const blob = new Blob([JSON.stringify(this.state.rules(), null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const projectName = this.state.activeProject()?.name ?? 'budgetpilot';
    a.download = `rules_${projectName}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async importRulesJsonFile(file: File): Promise<boolean> {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<RulesConfig>;
      const normalized = normalizeRulesConfig(parsed, {
        requireCategories: true,
        preserveTagsFrom: this.state.rules(),
      });

      return await this.state.updateRulesAndRecategorize(
        normalized,
        'rules.json imported and applied to Google Drive.',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid JSON format.';
      this.toast.error('rules.json Import Failed', msg);
      return false;
    }
  }
}
