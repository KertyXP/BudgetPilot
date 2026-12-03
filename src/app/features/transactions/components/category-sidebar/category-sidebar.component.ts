import { Component, HostListener, computed, input, output, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { normalizeSearchText } from '../../../../core/services/categorization-engine.service';
import { Category, UNCATEGORIZED_ID } from '../../../../models';
import {
  CategoryTreeStatNode,
  INTERACCOUNT_CATEGORY_ID,
  collectExpandableCategoryIds,
} from '../../transactions.models';

interface CategoryShortcutItem {
  id: string;
  label: string;
  count: number;
  activeButtonClass: string;
  inactiveButtonClass: string;
  inactiveDotClass: string;
  activeBadgeClass: string;
  inactiveBadgeClass: string;
  pillBadge: boolean;
}

@Component({
  selector: 'app-category-sidebar',
  standalone: true,
  imports: [NgTemplateOutlet, FormsModule],
  templateUrl: './category-sidebar.component.html',
})
export class CategorySidebarComponent {
  readonly UNCATEGORIZED_ID = UNCATEGORIZED_ID;

  readonly selectedCategory = input.required<string>();
  readonly uncategorizedCount = input.required<number>();
  readonly allCount = input.required<number>();
  readonly interAccountCount = input.required<number>();
  readonly totalCategoryCount = input.required<number>();
  readonly categoryTreeStats = input.required<CategoryTreeStatNode[]>();
  readonly collapsedParents = input.required<Set<string>>();
  readonly isSaving = input<boolean>(false);

  readonly categorySelected = output<string>();
  readonly toggleParentExpanded = output<string>();
  readonly toggleAllExpanded = output<void>();
  readonly createCategoryRequested = output<void>();
  readonly editCategoryRequested = output<Category>();
  readonly addSubcategoryRequested = output<Category>();
  readonly deleteCategoryRequested = output<Category>();

  readonly categoryFilterText = signal<string>('');
  readonly openCategoryMenu = signal<{ category: Category; top: number; left: number } | null>(
    null,
  );

  readonly shortcuts = computed<CategoryShortcutItem[]>(() => [
    {
      id: UNCATEGORIZED_ID,
      label: 'Sans catégorie',
      count: this.uncategorizedCount(),
      activeButtonClass: 'bg-amber-500 text-white shadow-xs',
      inactiveButtonClass:
        'bg-amber-50/80 text-amber-900 hover:bg-amber-100/80 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/70',
      inactiveDotClass: 'bg-amber-500',
      activeBadgeClass: 'bg-white/20 text-white',
      inactiveBadgeClass: 'bg-amber-200/80 text-amber-900 dark:bg-amber-900/80 dark:text-amber-200',
      pillBadge: true,
    },
    {
      id: 'all',
      label: 'Toutes les catégories',
      count: this.allCount(),
      activeButtonClass: 'bg-indigo-600 text-white shadow-xs',
      inactiveButtonClass:
        'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800',
      inactiveDotClass: 'bg-slate-400',
      activeBadgeClass: 'text-indigo-100',
      inactiveBadgeClass: 'text-slate-400 dark:text-slate-500',
      pillBadge: false,
    },
    {
      id: INTERACCOUNT_CATEGORY_ID,
      label: 'Intercomptes',
      count: this.interAccountCount(),
      activeButtonClass: 'bg-sky-600 text-white shadow-xs',
      inactiveButtonClass:
        'bg-sky-50/80 text-sky-900 hover:bg-sky-100/80 dark:bg-sky-950/40 dark:text-sky-200 dark:hover:bg-sky-950/70',
      inactiveDotClass: 'bg-sky-500',
      activeBadgeClass: 'bg-white/20 text-white',
      inactiveBadgeClass: 'bg-sky-200/80 text-sky-900 dark:bg-sky-900/80 dark:text-sky-200',
      pillBadge: true,
    },
  ]);

  readonly filteredCategoryTree = computed<CategoryTreeStatNode[]>(() => {
    const q = normalizeSearchText(this.categoryFilterText());
    const tree = this.categoryTreeStats();
    if (!q) return tree;

    const filterNodes = (nodes: CategoryTreeStatNode[]): CategoryTreeStatNode[] => {
      const result: CategoryTreeStatNode[] = [];
      for (const node of nodes) {
        if (normalizeSearchText(node.category.name).includes(q)) {
          result.push(node);
        } else {
          const matchingChildren = filterNodes(node.children);
          if (matchingChildren.length > 0) {
            result.push({ ...node, children: matchingChildren });
          }
        }
      }
      return result;
    };

    return filterNodes(tree);
  });

  readonly areAllParentsExpanded = computed<boolean>(() => {
    const ids = collectExpandableCategoryIds(this.categoryTreeStats());
    if (ids.length === 0) return true;
    const collapsed = this.collapsedParents();
    return ids.every((id) => !collapsed.has(id));
  });

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.openCategoryMenu()) {
      this.closeCategoryMenu();
    }
  }

  isParentExpanded(parentId: string): boolean {
    if (this.categoryFilterText().trim()) return true;
    return !this.collapsedParents().has(parentId);
  }

  toggleCategoryMenu(category: Category, event: MouseEvent): void {
    event.stopPropagation();
    const current = this.openCategoryMenu();
    if (current?.category.id === category.id) {
      this.openCategoryMenu.set(null);
      return;
    }

    const el = event.currentTarget as HTMLElement | null;
    const rect = el?.getBoundingClientRect();
    const menuWidth = 208;
    const menuHeight = 180;
    const top = rect
      ? Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 8))
      : 80;
    const left = rect
      ? Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8))
      : 80;

    this.openCategoryMenu.set({ category, top, left });
  }

  closeCategoryMenu(): void {
    this.openCategoryMenu.set(null);
  }

  onCreateCategory(): void {
    this.closeCategoryMenu();
    this.createCategoryRequested.emit();
  }

  onEditCategory(category: Category): void {
    this.closeCategoryMenu();
    this.editCategoryRequested.emit(category);
  }

  onAddSubcategory(parent: Category): void {
    this.closeCategoryMenu();
    this.addSubcategoryRequested.emit(parent);
  }

  onDeleteCategory(category: Category): void {
    this.closeCategoryMenu();
    this.deleteCategoryRequested.emit(category);
  }
}
