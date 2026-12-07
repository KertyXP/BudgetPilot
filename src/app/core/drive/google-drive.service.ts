import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import {
  DriveConflictError,
  DriveDataFileType,
  DriveFileMetadata,
  DriveLoadedFile,
  DriveProject,
  IbanGroup,
  ProjectFiles,
  RulesConfig,
  Transaction,
  TransactionsFile,
  createDefaultRulesConfig,
} from '../../models';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export const ROOT_FOLDER_NAME = 'Budget_App_Projects';
export const LEGACY_ROOT_FOLDER_NAME = 'Budget_App_Projets';
export const RULES_FILENAME = 'rules.json';
export const LEGACY_RULES_FILENAME = 'regles.json';
export const TRANSACTIONS_FILENAME = 'transactions.json';
export const RAW_EXPORTS_FOLDER = 'raw_exports';
export const LEGACY_RAW_EXPORTS_FOLDER = 'exports_bruts';

interface DriveListResponse {
  files: DriveFileMetadata[];
}

@Injectable({ providedIn: 'root' })
export class GoogleDriveService {
  private readonly http = inject(HttpClient);
  private rootFolderIdCache: string | null = null;

  clearCache(): void {
    this.rootFolderIdCache = null;
  }

  /**
   * Retrieves or automatically creates the root folder `Budget_App_Projects/`.
   * If not found, falls back to the legacy French folder `Budget_App_Projets/`
   * and renames it in-place to `Budget_App_Projects/`.
   */
  async ensureRootFolder(): Promise<string> {
    if (this.rootFolderIdCache) {
      return this.rootFolderIdCache;
    }

    const existing = await this.findRootFolderByName(ROOT_FOLDER_NAME);
    if (existing) {
      this.rootFolderIdCache = existing.id;
      return existing.id;
    }

    const legacy = await this.findRootFolderByName(LEGACY_ROOT_FOLDER_NAME);
    if (legacy) {
      await this.tryRenameFile(legacy.id, ROOT_FOLDER_NAME);
      this.rootFolderIdCache = legacy.id;
      return legacy.id;
    }

    const created = await this.createFolder(ROOT_FOLDER_NAME);
    this.rootFolderIdCache = created.id;
    return created.id;
  }

  /**
   * Lists project folders inside `Budget_App_Projects/`.
   */
  async listProjects(): Promise<DriveProject[]> {
    const rootId = await this.ensureRootFolder();
    const q = [
      `'${rootId}' in parents`,
      `mimeType = '${FOLDER_MIME}'`,
      'trashed = false',
    ].join(' and ');

    const files = await this.listFiles(q, 'modifiedTime desc');
    return files.map((f) => ({
      id: f.id,
      name: f.name,
      modifiedTime: f.modifiedTime,
    }));
  }

  /**
   * Creates a complete new project:
   * - Folder `<name>`
   * - Subfolder `raw_exports/`
   * - `rules.json` initialized with default categories
   * - Empty `transactions.json`
   */
  async createProject(projectName: string): Promise<DriveProject> {
    const cleanName = projectName.trim();
    if (!cleanName) {
      throw new Error('Project name cannot be empty.');
    }

    const rootId = await this.ensureRootFolder();

    // Check if a project with the same name already exists
    const duplicateQ = [
      `'${rootId}' in parents`,
      `name = '${this.escapeQuery(cleanName)}'`,
      `mimeType = '${FOLDER_MIME}'`,
      'trashed = false',
    ].join(' and ');
    const duplicates = await this.listFiles(duplicateQ);
    if (duplicates.length > 0) {
      throw new Error(`A project named "${cleanName}" already exists in your Google Drive.`);
    }

    const folder = await this.createFolder(cleanName, rootId);

    const initialRules = createDefaultRulesConfig();
    const initialTransactions: TransactionsFile = {
      version: 1,
      updatedAt: new Date().toISOString(),
      transactions: [],
    };

    await Promise.all([
      this.createFolder(RAW_EXPORTS_FOLDER, folder.id),
      this.createJsonFile(RULES_FILENAME, folder.id, initialRules),
      this.createJsonFile(TRANSACTIONS_FILENAME, folder.id, initialTransactions),
    ]);

    return {
      id: folder.id,
      name: folder.name,
      modifiedTime: folder.modifiedTime,
    };
  }

  /**
   * Opens an existing project, ensures `rules.json`, `transactions.json`,
   * and `raw_exports/` exist (migrating legacy French names `regles.json` and
   * `exports_bruts/` in-place if needed), then loads their contents and `modifiedTime`.
   */
  async openProject(project: DriveProject): Promise<{
    files: ProjectFiles;
    rules: RulesConfig;
    transactions: Transaction[];
  }> {
    const children = await this.listFiles(`'${project.id}' in parents and trashed = false`);

    let rulesMeta = children.find((f) => f.name === RULES_FILENAME && f.mimeType !== FOLDER_MIME);
    if (!rulesMeta) {
      const legacyRules = children.find(
        (f) => f.name === LEGACY_RULES_FILENAME && f.mimeType !== FOLDER_MIME,
      );
      if (legacyRules) {
        rulesMeta = (await this.tryRenameFile(legacyRules.id, RULES_FILENAME)) ?? legacyRules;
      }
    }

    let txMeta = children.find(
      (f) => f.name === TRANSACTIONS_FILENAME && f.mimeType !== FOLDER_MIME,
    );

    let rawFolder = children.find(
      (f) => f.name === RAW_EXPORTS_FOLDER && f.mimeType === FOLDER_MIME,
    );
    if (!rawFolder) {
      const legacyRawFolder = children.find(
        (f) => f.name === LEGACY_RAW_EXPORTS_FOLDER && f.mimeType === FOLDER_MIME,
      );
      if (legacyRawFolder) {
        rawFolder =
          (await this.tryRenameFile(legacyRawFolder.id, RAW_EXPORTS_FOLDER)) ?? legacyRawFolder;
      }
    }

    if (!rulesMeta) {
      rulesMeta = await this.createJsonFile(RULES_FILENAME, project.id, createDefaultRulesConfig());
    }
    if (!txMeta) {
      txMeta = await this.createJsonFile(TRANSACTIONS_FILENAME, project.id, {
        version: 1,
        updatedAt: new Date().toISOString(),
        transactions: [],
      } satisfies TransactionsFile);
    }
    if (!rawFolder) {
      rawFolder = await this.createFolder(RAW_EXPORTS_FOLDER, project.id);
    }

    const [rulesLoaded, txLoaded] = await Promise.all([
      this.loadJsonFile<Partial<RulesConfig>>(rulesMeta.id),
      this.loadJsonFile<TransactionsFile | Transaction[]>(txMeta.id),
    ]);

    const normalizedRules = this.normalizeRulesConfig(rulesLoaded.data);
    const normalizedTransactions = this.normalizeTransactionsData(txLoaded.data);

    return {
      files: {
        project,
        rulesFileId: rulesLoaded.fileId,
        rulesModifiedTime: rulesLoaded.modifiedTime,
        transactionsFileId: txLoaded.fileId,
        transactionsModifiedTime: txLoaded.modifiedTime,
        rawExportsFolderId: rawFolder.id,
      },
      rules: normalizedRules,
      transactions: normalizedTransactions,
    };
  }

  async loadJsonFile<T>(fileId: string): Promise<DriveLoadedFile<T>> {
    const [meta, content] = await Promise.all([
      this.getFileMetadata(fileId),
      firstValueFrom(
        this.http.get<T>(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`, {
          params: new HttpParams().set('alt', 'media'),
        }),
      ),
    ]);

    return {
      fileId: meta.id,
      modifiedTime: meta.modifiedTime,
      data: content,
    };
  }

  async getFileMetadata(fileId: string): Promise<DriveFileMetadata> {
    return firstValueFrom(
      this.http.get<DriveFileMetadata>(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`, {
        params: new HttpParams().set('fields', 'id,name,mimeType,modifiedTime,size'),
      }),
    );
  }

  /**
   * Saves a JSON file to Google Drive with optimistic `modifiedTime` checking.
   * Ensures the file is always saved under its canonical English filename
   * (`rules.json` or `transactions.json`).
   * If the remote file changed since it was loaded and `forceOverwrite` is false,
   * throws a `DriveConflictError`.
   */
  async saveJsonFile<T>(
    fileId: string,
    data: T,
    expectedModifiedTime: string,
    fileType: DriveDataFileType,
    forceOverwrite = false,
  ): Promise<string> {
    if (!forceOverwrite && expectedModifiedTime) {
      const remoteMeta = await this.getFileMetadata(fileId);
      if (remoteMeta.modifiedTime && remoteMeta.modifiedTime !== expectedModifiedTime) {
        throw new DriveConflictError(fileType, expectedModifiedTime, remoteMeta.modifiedTime);
      }
    }

    const updated = await firstValueFrom(
      this.http.patch<DriveFileMetadata>(
        `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}`,
        JSON.stringify(data, null, 2),
        {
          params: new HttpParams()
            .set('uploadType', 'media')
            .set('fields', 'id,name,modifiedTime'),
          headers: new HttpHeaders({ 'Content-Type': 'application/json; charset=UTF-8' }),
        },
      ),
    );

    const targetName = fileType === 'rules' ? RULES_FILENAME : TRANSACTIONS_FILENAME;
    if (updated.name && updated.name !== targetName) {
      const renamed = await this.renameFile(fileId, targetName);
      return renamed.modifiedTime;
    }

    return updated.modifiedTime;
  }

  /**
   * Archives a raw CSV file into the project's `raw_exports/` subfolder.
   */
  async uploadRawCsv(
    rawExportsFolderId: string,
    originalFileName: string,
    csvContent: string,
  ): Promise<DriveFileMetadata> {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const safeName = originalFileName.replace(/[^\w.\-() ]+/g, '_');
    const archiveName = `${timestamp}_${safeName}`;

    return this.uploadMultipartFile(
      {
        name: archiveName,
        parents: [rawExportsFolderId],
        mimeType: 'text/csv',
      },
      csvContent,
      'text/csv; charset=UTF-8',
    );
  }

  async listRawExports(rawExportsFolderId: string): Promise<DriveFileMetadata[]> {
    const q = [`'${rawExportsFolderId}' in parents`, 'trashed = false'].join(' and ');
    return this.listFiles(q, 'modifiedTime desc');
  }

  /**
   * Downloads the raw text content of a file (e.g., CSV archive in `raw_exports/`).
   */
  async downloadFileText(fileId: string): Promise<string> {
    return firstValueFrom(
      this.http.get(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`, {
        params: new HttpParams().set('alt', 'media'),
        responseType: 'text',
      }),
    );
  }

  private async findRootFolderByName(name: string): Promise<DriveFileMetadata | null> {
    const q = [
      `name = '${this.escapeQuery(name)}'`,
      `mimeType = '${FOLDER_MIME}'`,
      'trashed = false',
    ].join(' and ');

    const matches = await this.listFiles(q, 'modifiedTime desc');
    return matches[0] ?? null;
  }

  private async renameFile(fileId: string, newName: string): Promise<DriveFileMetadata> {
    return firstValueFrom(
      this.http.patch<DriveFileMetadata>(
        `${DRIVE_API}/files/${encodeURIComponent(fileId)}`,
        { name: newName },
        {
          params: new HttpParams().set('fields', 'id,name,mimeType,modifiedTime,size'),
        },
      ),
    );
  }

  private async tryRenameFile(fileId: string, newName: string): Promise<DriveFileMetadata | null> {
    try {
      return await this.renameFile(fileId, newName);
    } catch {
      return null;
    }
  }

  private async listFiles(query: string, orderBy?: string): Promise<DriveFileMetadata[]> {
    let params = new HttpParams()
      .set('q', query)
      .set('fields', 'files(id,name,mimeType,modifiedTime,size)')
      .set('pageSize', '200')
      .set('spaces', 'drive');

    if (orderBy) {
      params = params.set('orderBy', orderBy);
    }

    const res = await firstValueFrom(
      this.http.get<DriveListResponse>(`${DRIVE_API}/files`, { params }),
    );
    return res.files ?? [];
  }

  private async createFolder(name: string, parentId?: string): Promise<DriveFileMetadata> {
    const metadata: Record<string, unknown> = {
      name,
      mimeType: FOLDER_MIME,
    };
    if (parentId) {
      metadata['parents'] = [parentId];
    }

    return firstValueFrom(
      this.http.post<DriveFileMetadata>(`${DRIVE_API}/files`, metadata, {
        params: new HttpParams().set('fields', 'id,name,mimeType,modifiedTime'),
      }),
    );
  }

  private async createJsonFile<T>(
    name: string,
    parentId: string,
    data: T,
  ): Promise<DriveFileMetadata> {
    return this.uploadMultipartFile(
      {
        name,
        parents: [parentId],
        mimeType: 'application/json',
      },
      JSON.stringify(data, null, 2),
      'application/json; charset=UTF-8',
    );
  }

  private async uploadMultipartFile(
    metadata: Record<string, unknown>,
    content: string,
    contentType: string,
  ): Promise<DriveFileMetadata> {
    const boundary = `-------BudgetPilotBoundary${Date.now().toString(36)}`;
    const delimiter = `\r\n--${boundary}\r\n`;
    const closeDelimiter = `\r\n--${boundary}--`;

    const multipartBody =
      delimiter +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(metadata) +
      delimiter +
      `Content-Type: ${contentType}\r\n\r\n` +
      content +
      closeDelimiter;

    return firstValueFrom(
      this.http.post<DriveFileMetadata>(`${DRIVE_UPLOAD_API}/files`, multipartBody, {
        params: new HttpParams()
          .set('uploadType', 'multipart')
          .set('fields', 'id,name,mimeType,modifiedTime,size'),
        headers: new HttpHeaders({
          'Content-Type': `multipart/related; boundary=${boundary}`,
        }),
      }),
    );
  }

  private escapeQuery(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  }

  private normalizeRulesConfig(raw: Partial<RulesConfig> | null | undefined): RulesConfig {
    const fallback = createDefaultRulesConfig();
    if (!raw || typeof raw !== 'object') {
      return fallback;
    }
    const categories =
      Array.isArray(raw.categories) && raw.categories.length > 0
        ? raw.categories.map((c) => ({
            ...c,
            color: c.color || '#94a3b8',
          }))
        : fallback.categories;

    const ibanGroups: IbanGroup[] = Array.isArray(raw.ibanGroups)
      ? raw.ibanGroups
          .filter((g) => Boolean(g?.id && g?.name?.trim()))
          .map((g) => {
            const uniqueIbans = Array.from(
              new Set(
                (Array.isArray(g.ibans) ? g.ibans : [])
                  .map((iban) => (typeof iban === 'string' ? iban.replace(/\s+/g, '').toUpperCase() : ''))
                  .filter(Boolean),
              ),
            );
            return {
              id: g.id,
              name: g.name.trim(),
              ibans: uniqueIbans,
            };
          })
          .filter((g) => g.ibans.length > 0)
      : [];

    return {
      categories,
      ibanRules: raw.ibanRules && typeof raw.ibanRules === 'object' ? raw.ibanRules : {},
      keywordRules: Array.isArray(raw.keywordRules) ? raw.keywordRules : [],
      ignoredTransferRules: Array.isArray(raw.ignoredTransferRules)
        ? raw.ignoredTransferRules
        : [],
      ibanGroups,
      fileTags: Array.isArray(raw.fileTags)
        ? raw.fileTags.filter((t) => Boolean(t?.id && t?.name)).map((t) => ({
            id: t.id,
            name: t.name,
            color: t.color || '#6366f1',
          }))
        : [],
      importedFileTags:
        raw.importedFileTags && typeof raw.importedFileTags === 'object'
          ? { ...raw.importedFileTags }
          : {},
      accountFileTags:
        raw.accountFileTags && typeof raw.accountFileTags === 'object'
          ? { ...raw.accountFileTags }
          : {},
    };
  }

  private normalizeTransactionsData(
    raw: TransactionsFile | Transaction[] | null | undefined,
  ): Transaction[] {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    if (Array.isArray(raw.transactions)) return raw.transactions;
    return [];
  }
}
