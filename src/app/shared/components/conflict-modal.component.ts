import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { BudgetStateService } from '../../core/services/budget-state.service';

@Component({
  selector: 'app-conflict-modal',
  imports: [DatePipe],
  templateUrl: './conflict-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConflictModalComponent {
  readonly state = inject(BudgetStateService);
}
