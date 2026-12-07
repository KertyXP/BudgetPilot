import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import {
  GoogleDriveService,
  LEGACY_RAW_EXPORTS_FOLDER,
  LEGACY_ROOT_FOLDER_NAME,
  LEGACY_RULES_FILENAME,
  RAW_EXPORTS_FOLDER,
  ROOT_FOLDER_NAME,
  RULES_FILENAME,
  TRANSACTIONS_FILENAME,
} from './google-drive.service';
import { createDefaultRulesConfig } from '../../models';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

describe('GoogleDriveService (English naming & French legacy migration)', () => {
  let service: GoogleDriveService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(GoogleDriveService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    try {
      httpMock.verify();
    } finally {
      TestBed.resetTestingModule();
    }
  });

  it('uses English root folder directly when Budget_App_Projects exists', async () => {
    const promise = service.ensureRootFolder();

    const listEn = httpMock.expectOne((r) => r.url === `${DRIVE_API}/files` && r.method === 'GET');
    expect(listEn.request.params.get('q')).toContain(`name = '${ROOT_FOLDER_NAME}'`);
    listEn.flush({
      files: [
        {
          id: 'root_en',
          name: ROOT_FOLDER_NAME,
          mimeType: FOLDER_MIME,
          modifiedTime: '2026-12-01T10:00:00.000Z',
        },
      ],
    });

    await expect(promise).resolves.toBe('root_en');
  });

  it('falls back to legacy Budget_App_Projets and renames it to Budget_App_Projects', async () => {
    const promise = service.ensureRootFolder();

    // 1. Search English name -> empty
    const listEn = httpMock.expectOne((r) => r.url === `${DRIVE_API}/files` && r.method === 'GET');
    expect(listEn.request.params.get('q')).toContain(`name = '${ROOT_FOLDER_NAME}'`);
    listEn.flush({ files: [] });

    await flushMicrotasks();

    // 2. Search legacy French name -> found
    const listFr = httpMock.expectOne((r) => r.url === `${DRIVE_API}/files` && r.method === 'GET');
    expect(listFr.request.params.get('q')).toContain(`name = '${LEGACY_ROOT_FOLDER_NAME}'`);
    listFr.flush({
      files: [
        {
          id: 'root_legacy',
          name: LEGACY_ROOT_FOLDER_NAME,
          mimeType: FOLDER_MIME,
          modifiedTime: '2026-11-01T10:00:00.000Z',
        },
      ],
    });

    await flushMicrotasks();

    // 3. Rename in-place to English
    const renameReq = httpMock.expectOne(
      (r) => r.url === `${DRIVE_API}/files/root_legacy` && r.method === 'PATCH',
    );
    expect(renameReq.request.body).toEqual({ name: ROOT_FOLDER_NAME });
    renameReq.flush({
      id: 'root_legacy',
      name: ROOT_FOLDER_NAME,
      mimeType: FOLDER_MIME,
      modifiedTime: '2026-12-06T12:00:00.000Z',
    });

    await expect(promise).resolves.toBe('root_legacy');
  });

  it('creates Budget_App_Projects when neither English nor legacy root folder exists', async () => {
    const promise = service.ensureRootFolder();

    const listEn = httpMock.expectOne((r) => r.url === `${DRIVE_API}/files` && r.method === 'GET');
    listEn.flush({ files: [] });
    await flushMicrotasks();

    const listFr = httpMock.expectOne((r) => r.url === `${DRIVE_API}/files` && r.method === 'GET');
    listFr.flush({ files: [] });
    await flushMicrotasks();

    const createReq = httpMock.expectOne(
      (r) => r.url === `${DRIVE_API}/files` && r.method === 'POST',
    );
    expect(createReq.request.body).toEqual({
      name: ROOT_FOLDER_NAME,
      mimeType: FOLDER_MIME,
    });
    createReq.flush({
      id: 'root_new',
      name: ROOT_FOLDER_NAME,
      mimeType: FOLDER_MIME,
      modifiedTime: '2026-12-06T12:00:00.000Z',
    });

    await expect(promise).resolves.toBe('root_new');
  });

  it('migrates legacy regles.json and exports_bruts/ to rules.json and raw_exports/ when opening a project', async () => {
    const project = {
      id: 'proj_1',
      name: 'Budget_2026',
      modifiedTime: '2026-12-01T00:00:00.000Z',
    };
    const promise = service.openProject(project);

    // 1. List project children -> legacy French names present
    const listReq = httpMock.expectOne((r) => r.url === `${DRIVE_API}/files` && r.method === 'GET');
    listReq.flush({
      files: [
        {
          id: 'rules_1',
          name: LEGACY_RULES_FILENAME,
          mimeType: 'application/json',
          modifiedTime: '2026-11-20T10:00:00.000Z',
        },
        {
          id: 'tx_1',
          name: TRANSACTIONS_FILENAME,
          mimeType: 'application/json',
          modifiedTime: '2026-11-20T10:05:00.000Z',
        },
        {
          id: 'raw_1',
          name: LEGACY_RAW_EXPORTS_FOLDER,
          mimeType: FOLDER_MIME,
          modifiedTime: '2026-11-20T10:00:00.000Z',
        },
      ],
    });

    await flushMicrotasks();

    // 2. Rename regles.json -> rules.json
    const renameRules = httpMock.expectOne(
      (r) => r.url === `${DRIVE_API}/files/rules_1` && r.method === 'PATCH',
    );
    expect(renameRules.request.body).toEqual({ name: RULES_FILENAME });
    renameRules.flush({
      id: 'rules_1',
      name: RULES_FILENAME,
      mimeType: 'application/json',
      modifiedTime: '2026-12-06T12:01:00.000Z',
    });

    await flushMicrotasks();

    // 3. Rename exports_bruts -> raw_exports
    const renameRaw = httpMock.expectOne(
      (r) => r.url === `${DRIVE_API}/files/raw_1` && r.method === 'PATCH',
    );
    expect(renameRaw.request.body).toEqual({ name: RAW_EXPORTS_FOLDER });
    renameRaw.flush({
      id: 'raw_1',
      name: RAW_EXPORTS_FOLDER,
      mimeType: FOLDER_MIME,
      modifiedTime: '2026-12-06T12:01:01.000Z',
    });

    await flushMicrotasks();

    // 4. Load metadata + media for both JSON files
    const rulesMetaReq = httpMock.expectOne(
      (r) =>
        r.url === `${DRIVE_API}/files/rules_1` &&
        r.method === 'GET' &&
        r.params.get('fields') !== null,
    );
    const rulesMediaReq = httpMock.expectOne(
      (r) =>
        r.url === `${DRIVE_API}/files/rules_1` &&
        r.method === 'GET' &&
        r.params.get('alt') === 'media',
    );
    const txMetaReq = httpMock.expectOne(
      (r) =>
        r.url === `${DRIVE_API}/files/tx_1` &&
        r.method === 'GET' &&
        r.params.get('fields') !== null,
    );
    const txMediaReq = httpMock.expectOne(
      (r) =>
        r.url === `${DRIVE_API}/files/tx_1` &&
        r.method === 'GET' &&
        r.params.get('alt') === 'media',
    );

    rulesMetaReq.flush({
      id: 'rules_1',
      name: RULES_FILENAME,
      mimeType: 'application/json',
      modifiedTime: '2026-12-06T12:01:00.000Z',
    });
    rulesMediaReq.flush(createDefaultRulesConfig());
    txMetaReq.flush({
      id: 'tx_1',
      name: TRANSACTIONS_FILENAME,
      mimeType: 'application/json',
      modifiedTime: '2026-11-20T10:05:00.000Z',
    });
    txMediaReq.flush({ version: 1, updatedAt: '2026-11-20T10:05:00.000Z', transactions: [] });

    const opened = await promise;
    expect(opened.files.rulesFileId).toBe('rules_1');
    expect(opened.files.rulesModifiedTime).toBe('2026-12-06T12:01:00.000Z');
    expect(opened.files.transactionsFileId).toBe('tx_1');
    expect(opened.files.rawExportsFolderId).toBe('raw_1');
  });

  it('always saves rules under rules.json and renames if Drive still reports regles.json', async () => {
    const promise = service.saveJsonFile(
      'rules_1',
      createDefaultRulesConfig(),
      '2026-11-20T10:00:00.000Z',
      'rules',
    );

    // 1. Optimistic modifiedTime check
    const metaCheck = httpMock.expectOne(
      (r) => r.url === `${DRIVE_API}/files/rules_1` && r.method === 'GET',
    );
    metaCheck.flush({
      id: 'rules_1',
      name: LEGACY_RULES_FILENAME,
      mimeType: 'application/json',
      modifiedTime: '2026-11-20T10:00:00.000Z',
    });

    await flushMicrotasks();

    // 2. Upload media -> response reveals legacy name
    const uploadPatch = httpMock.expectOne(
      (r) => r.url === `${DRIVE_UPLOAD_API}/files/rules_1` && r.method === 'PATCH',
    );
    expect(uploadPatch.request.params.get('fields')).toContain('name');
    uploadPatch.flush({
      id: 'rules_1',
      name: LEGACY_RULES_FILENAME,
      modifiedTime: '2026-12-06T12:05:00.000Z',
    });

    await flushMicrotasks();

    // 3. Automatic rename to rules.json
    const renameReq = httpMock.expectOne(
      (r) => r.url === `${DRIVE_API}/files/rules_1` && r.method === 'PATCH',
    );
    expect(renameReq.request.body).toEqual({ name: RULES_FILENAME });
    renameReq.flush({
      id: 'rules_1',
      name: RULES_FILENAME,
      mimeType: 'application/json',
      modifiedTime: '2026-12-06T12:05:01.000Z',
    });

    await expect(promise).resolves.toBe('2026-12-06T12:05:01.000Z');
  });

  it('does not send an extra rename request when saving a file already named rules.json', async () => {
    const promise = service.saveJsonFile(
      'rules_1',
      createDefaultRulesConfig(),
      '2026-12-06T12:00:00.000Z',
      'rules',
    );

    const metaCheck = httpMock.expectOne(
      (r) => r.url === `${DRIVE_API}/files/rules_1` && r.method === 'GET',
    );
    metaCheck.flush({
      id: 'rules_1',
      name: RULES_FILENAME,
      mimeType: 'application/json',
      modifiedTime: '2026-12-06T12:00:00.000Z',
    });

    await flushMicrotasks();

    const uploadPatch = httpMock.expectOne(
      (r) => r.url === `${DRIVE_UPLOAD_API}/files/rules_1` && r.method === 'PATCH',
    );
    uploadPatch.flush({
      id: 'rules_1',
      name: RULES_FILENAME,
      modifiedTime: '2026-12-06T12:10:00.000Z',
    });

    await expect(promise).resolves.toBe('2026-12-06T12:10:00.000Z');
  });
});
