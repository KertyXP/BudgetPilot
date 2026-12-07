import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { BudgetStateService } from '../../core/services/budget-state.service';
import { DriveProject } from '../../models';
import { ThemeToggleButtonComponent } from '../../shared/components/theme-toggle-button/theme-toggle-button.component';

@Component({
  selector: 'app-auth-projects',
  imports: [DatePipe, FormsModule, ThemeToggleButtonComponent],
  templateUrl: './auth-projects.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AuthProjectsComponent implements OnInit {
  readonly auth = inject(AuthService);
  readonly state = inject(BudgetStateService);
  private readonly router = inject(Router);

  readonly skeletonCards = [1, 2, 3];
  readonly showCreateForm = signal(false);
  readonly newProjectName = signal(`Budget_${new Date().getFullYear()}`);

  ngOnInit(): void {
    void this.initSession();
  }

  private async initSession(): Promise<void> {
    if (this.auth.isInitializing()) {
      await this.auth.initializeSession();
    }
    if (this.auth.isAuthenticated()) {
      await this.refreshProjects();
    }
  }

  async onLogin(): Promise<void> {
    const ok = await this.auth.loginWithGoogle();
    if (ok) {
      await this.refreshProjects();
    }
  }

  async refreshProjects(): Promise<void> {
    try {
      await this.state.loadProjects();
    } catch {
      // Handled by toast/syncError
    }
  }

  async onCreateProject(): Promise<void> {
    const name = this.newProjectName().trim();
    if (!name) return;
    try {
      await this.state.createAndOpenProject(name);
      this.showCreateForm.set(false);
      await this.router.navigate(['/dashboard']);
    } catch {
      // Handled by toast
    }
  }

  async onSelectProject(project: DriveProject): Promise<void> {
    try {
      await this.state.selectProject(project);
      await this.router.navigate(['/dashboard']);
    } catch {
      // Handled by toast
    }
  }

  async onLogout(): Promise<void> {
    await this.auth.logout();
    this.state.resetAll();
  }
}
