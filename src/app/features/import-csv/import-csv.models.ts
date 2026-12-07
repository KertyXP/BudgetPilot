import { FileTag } from '../../models';

export interface FilePreviewModalState {
  title: string;
  fileId?: string;
  tag?: FileTag | null;
  rawText: string;
  isLoading: boolean;
  error?: string;
}

export interface ImportSummary {
  imported: number;
  duplicates: number;
  enriched?: number;
}
