import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CATEGORY_COLOR_PALETTE, DriveFileMetadata, FileTag } from '../../../../models';
import { ColorPalettePickerComponent } from '../../../../shared/components/color-palette-picker/color-palette-picker.component';
import { FileTagBadgeComponent } from '../../../../shared/components/file-tag-badge/file-tag-badge.component';

@Component({
  selector: 'app-csv-archives-section',
  imports: [DatePipe, FormsModule, ColorPalettePickerComponent, FileTagBadgeComponent],
  templateUrl: './csv-archives-section.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CsvArchivesSectionComponent {
  readonly rawArchives = input.required<DriveFileMetadata[]>();
  readonly fileTags = input.required<FileTag[]>();
  readonly fileTagMap = input.required<Map<string, FileTag>>();
  readonly importedFileTags = input.required<Record<string, string>>();
  readonly isLoadingArchives = input<boolean>(false);
  readonly isSaving = input<boolean>(false);
  readonly isSyncingArchives = input<boolean>(false);
  readonly reimportingFileId = input<string | null>(null);
  readonly suspectedDuplicateCount = input<number>(0);
  readonly legacyMetadataMissingCount = input<number>(0);

  readonly refreshRequested = output<void>();
  readonly syncAllRequested = output<void>();
  readonly reimportRequested = output<DriveFileMetadata>();
  readonly previewRequested = output<DriveFileMetadata>();
  readonly assignTagRequested = output<{ fileId: string; tagId: string }>();
  readonly createTagRequested = output<{ name: string; color: string }>();
  readonly deleteTagRequested = output<FileTag>();

  readonly tagPalette = CATEGORY_COLOR_PALETTE.slice(0, 10);
  readonly showTagCreator = signal(false);
  readonly activeTagFilter = signal<string>('all');
  readonly newTagName = signal('');
  readonly newTagColor = signal('#6366f1');

  /** Precomputed counts by tagId to avoid O(T * A) filtering on every CD cycle */
  readonly archiveTagStats = computed(() => {
    const mapping = this.importedFileTags();
    const tagMap = this.fileTagMap();
    const counts = new Map<string, number>();
    let untagged = 0;

    for (const file of this.rawArchives()) {
      const tagId = mapping[file.id];
      if (!tagId || !tagMap.has(tagId)) {
        untagged++;
      } else {
        counts.set(tagId, (counts.get(tagId) ?? 0) + 1);
      }
    }

    return { counts, untagged };
  });

  readonly filteredArchives = computed(() => {
    const filter = this.activeTagFilter();
    const mapping = this.importedFileTags();
    const tagMap = this.fileTagMap();

    if (filter === 'all') return this.rawArchives();
    if (filter === 'untagged') {
      return this.rawArchives().filter((f) => {
        const tagId = mapping[f.id];
        return !tagId || !tagMap.has(tagId);
      });
    }
    return this.rawArchives().filter((f) => mapping[f.id] === filter);
  });

  getArchiveTag(fileId: string): FileTag | null {
    const tagId = this.importedFileTags()[fileId];
    return tagId ? (this.fileTagMap().get(tagId) ?? null) : null;
  }

  submitNewTag(): void {
    const name = this.newTagName().trim();
    if (!name) return;
    this.createTagRequested.emit({ name, color: this.newTagColor() || '#6366f1' });
    this.newTagName.set('');
    this.showTagCreator.set(false);
  }

  onDeleteTag(tag: FileTag): void {
    if (this.activeTagFilter() === tag.id) {
      this.activeTagFilter.set('all');
    }
    this.deleteTagRequested.emit(tag);
  }
}
