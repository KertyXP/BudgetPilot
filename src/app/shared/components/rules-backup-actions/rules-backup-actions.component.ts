import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RulesBackupService } from '../../../core/services/rules-backup.service';

@Component({
  selector: 'app-rules-backup-actions',
  templateUrl: './rules-backup-actions.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RulesBackupActionsComponent {
  private readonly backup = inject(RulesBackupService);

  readonly exportLabel = input<string>('Export rules.json');
  readonly importLabel = input<string>('Import rules.json');

  onExport(): void {
    this.backup.exportRulesJson();
  }

  async onImport(event: Event): Promise<void> {
    const inputEl = event.target as HTMLInputElement;
    const file = inputEl.files?.[0];
    if (!file) return;
    inputEl.value = '';
    await this.backup.importRulesJsonFile(file);
  }
}
