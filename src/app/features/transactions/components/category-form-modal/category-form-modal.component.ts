import { Component, HostListener, OnInit, computed, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  CATEGORY_COLOR_PALETTE,
  Category,
  FlatCategoryOption,
  getCategoryAndDescendantIds,
} from '../../../../models';
import { ModalDialogComponent } from '../../../../shared/components/modal-dialog/modal-dialog.component';
import { CategoryFormSubmitEvent } from '../../transactions.models';

@Component({
  selector: 'app-category-form-modal',
  standalone: true,
  imports: [FormsModule, ModalDialogComponent],
  templateUrl: './category-form-modal.component.html',
})
export class CategoryFormModalComponent implements OnInit {
  readonly colorPalette = CATEGORY_COLOR_PALETTE;

  readonly editingCategory = input<Category | null>(null);
  readonly initialParent = input<Category | null>(null);
  readonly categories = input.required<Category[]>();
  readonly flatCategoryOptions = input.required<FlatCategoryOption[]>();
  readonly categoryMap = input.required<Map<string, Category>>();
  readonly isSaving = input<boolean>(false);

  readonly closed = output<void>();
  readonly submitted = output<CategoryFormSubmitEvent>();

  name = '';
  parentId = '';
  color = '#3b82f6';
  isInternalTransfer = false;

  readonly availableParents = computed<FlatCategoryOption[]>(() => {
    const editId = this.editingCategory()?.id ?? null;
    const excluded = editId ? getCategoryAndDescendantIds(editId, this.categories()) : null;
    return this.flatCategoryOptions().filter((opt) => !excluded || !excluded.has(opt.category.id));
  });

  ngOnInit(): void {
    const editing = this.editingCategory();
    const parent = this.initialParent();
    if (editing) {
      this.name = editing.name;
      this.parentId = editing.parentId ?? '';
      this.color = editing.color || '#3b82f6';
      this.isInternalTransfer = Boolean(editing.isInternalTransfer);
    } else if (parent) {
      this.name = '';
      this.parentId = parent.id;
      this.color = parent.color || '#3b82f6';
      this.isInternalTransfer = Boolean(parent.isInternalTransfer);
    } else {
      this.name = '';
      this.parentId = '';
      this.color = '#3b82f6';
      this.isInternalTransfer = false;
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closed.emit();
  }

  modalTitle(): string {
    if (this.editingCategory()) return 'Modifier la catégorie';
    if (this.parentId) return 'Nouvelle sous-catégorie';
    return 'Nouvelle catégorie';
  }

  onParentChanged(newParentId: string): void {
    if (newParentId && !this.editingCategory()) {
      const parent = this.categoryMap().get(newParentId);
      if (parent?.color) {
        this.color = parent.color;
      }
    }
  }

  submit(): void {
    const trimmed = this.name.trim();
    if (!trimmed) return;
    this.submitted.emit({
      editingCategoryId: this.editingCategory()?.id ?? null,
      name: trimmed,
      parentId: this.parentId.trim() || undefined,
      color: this.color,
      isInternalTransfer: this.isInternalTransfer,
    });
  }
}
