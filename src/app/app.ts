import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from './core/auth/auth.service';
import { BudgetStateService } from './core/services/budget-state.service';
import { ConflictModalComponent } from './shared/components/conflict-modal.component';
import { ThemeToggleButtonComponent } from './shared/components/theme-toggle-button/theme-toggle-button.component';
import { ToastContainerComponent } from './shared/components/toast-container.component';

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    ToastContainerComponent,
    ConflictModalComponent,
    ThemeToggleButtonComponent,
  ],
  templateUrl: './app.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:beforeunload)': 'onBeforeUnload($event)',
  },
})
export class App {
  readonly auth = inject(AuthService);
  readonly state = inject(BudgetStateService);
  private readonly router = inject(Router);

  readonly showShell = computed(
    () => this.auth.isAuthenticated() && this.state.activeProject() !== null,
  );

  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.state.isSyncing()) {
      event.preventDefault();
    }
  }

  async switchProject(): Promise<void> {
    await this.state.flushPendingBackgroundSync();
    this.state.closeProject();
    await this.router.navigate(['/']);
  }

  async logout(): Promise<void> {
    await this.state.flushPendingBackgroundSync();
    await this.auth.logout();
    this.state.resetAll();
    await this.router.navigate(['/']);
  }
}
