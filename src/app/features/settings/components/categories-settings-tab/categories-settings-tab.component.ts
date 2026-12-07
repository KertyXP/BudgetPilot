import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { BudgetStateService } from '../../../../core/services/budget-state.service';
import {
  CATEGORY_COLOR_PALETTE,
  Category,
  getCategoryAndDescendantIds,
} from '../../../../models';
import { ColorPalettePickerComponent } from '../../../../shared/components/color-palette-picker/color-palette-picker.component';

@Component({
  selector: 'app-categories-settings-tab',
  imports: [NgTemplateOutlet, FormsModule, ColorPalettePickerComponent],
  templateUrl: './categories-settings-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CategoriesSettingsTabComponent {
  readonly state = inject(BudgetStateService);
  readonly colorPalette = CATEGORY_COLOR_PALETTE;

  readonly editingCategoryId = signal<string | null>(null);
  readonly catName = signal('');
  readonly catParentId = signal('');
  readonly catColor = signal('#3b82f6');
  readonly catIsInternalTransfer = signal(false);

  readonly availableParentOptions = computed(() => {
    const editId = this.editingCategoryId();
    const excluded = editId
      ? getCategoryAndDescendantIds(editId, this.state.rules().categories)
      : null;
    return this.state
      .flatCategoryOptions()
      .filter((opt) => !excluded || !excluded.has(opt.category.id));
  });

  prepareAddSubcategory(parent: Category): void {
    this.editingCategoryId.set(null);
    this.catName.set('');
    this.catParentId.set(parent.id);
    this.catColor.set(parent.color);
    this.catIsInternalTransfer.set(Boolean(parent.isInternalTransfer));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  onParentSelectionChanged(parentId: string): void {
    this.catParentId.set(parentId);
    if (parentId && !this.editingCategoryId()) {
      const parent = this.state.categoryMap().get(parentId);
      if (parent?.color) {
        this.catColor.set(parent.color);
      }
    }
  }

  startEditCategory(cat: Category): void {
    this.editingCategoryId.set(cat.id);
    this.catName.set(cat.name);
    this.catParentId.set(cat.parentId ?? '');
    this.catColor.set(cat.color || '#3b82f6');
    this.catIsInternalTransfer.set(Boolean(cat.isInternalTransfer));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  cancelEditCategory(): void {
    this.editingCategoryId.set(null);
    this.catName.set('');
    this.catParentId.set('');
    this.catColor.set('#3b82f6');
    this.catIsInternalTransfer.set(false);
  }

  async saveCategory(): Promise<void> {
    const name = this.catName().trim();
    if (!name) return;

    const ok = await this.state.saveCategory({
      editingCategoryId: this.editingCategoryId(),
      name,
      parentId: this.catParentId().trim() || undefined,
      color: this.catColor(),
      isInternalTransfer: this.catIsInternalTransfer(),
    });

    if (ok) {
      this.cancelEditCategory();
    }
  }

  async quickUpdateColor(cat: Category, event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    await this.state.updateCategoryColor(cat, input.value);
  }

  async deleteCategory(cat: Category): Promise<void> {
    const idsToRemove = getCategoryAndDescendantIds(cat.id, this.state.rules().categories);
    const descendantCount = idsToRemove.size - 1;
    const confirmMsg =
      descendantCount > 0
        ? `Delete category "${cat.name}" and its ${descendantCount} subcategory(ies)?`
        : `Delete category "${cat.name}"?`;

    if (!window.confirm(confirmMsg)) return;

    const removedIds = await this.state.deleteCategory(cat);
    const editId = this.editingCategoryId();
    if (removedIds && editId && removedIds.has(editId)) {
      this.cancelEditCategory();
    }
  }

  async applyFortisTemplate(): Promise<void> {
    const confirmed = window.confirm(
      'Replace your current categories with the default 2-level template (inspired by Fortis: Fixed Expenses, Food & Drinks, Miscellaneous, etc.)? Your inter-account rules will be preserved.',
    );
    if (!confirmed) return;

    const ok = await this.state.applyDefaultCategoryTemplate();
    if (ok) {
      this.cancelEditCategory();
    }
  }
}
