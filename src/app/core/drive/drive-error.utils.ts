import { HttpErrorResponse } from '@angular/common/http';

interface GoogleApiErrorPayload {
  error?: {
    message?: string;
    status?: string;
    errors?: { reason?: string; message?: string }[];
  };
}

/**
 * Formats Google Drive HTTP errors and generic exceptions into user-friendly messages.
 */
export function extractDriveError(err: unknown, fallback: string): string {
  if (err instanceof HttpErrorResponse) {
    const gErr = (err.error as GoogleApiErrorPayload | null)?.error;
    const reason = gErr?.errors?.[0]?.reason ?? gErr?.status ?? '';
    const rawMessage = gErr?.message ?? '';

    if (reason === 'accessNotConfigured' || rawMessage.includes('has not been used in project')) {
      return 'Google Drive API is not enabled on your Google Cloud Console project (APIs & Services → Library → Google Drive API → Enable).';
    }
    if (
      reason === 'insufficientPermissions' ||
      reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' ||
      rawMessage.includes('insufficient authentication scopes')
    ) {
      return 'Missing Google Drive permission: sign out and sign in again, making sure to check the Google Drive access box on the consent screen.';
    }
    if (rawMessage) {
      return `Google Drive (${err.status}): ${rawMessage}`;
    }
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}
