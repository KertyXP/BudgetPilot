/**
 * Shared text, IBAN, regex, and identifier normalization utilities.
 */

export function normalizeIban(iban: string | undefined | null): string {
  if (!iban) return '';
  return iban.replace(/\s+/g, '').toUpperCase();
}

export function formatIban(iban: string | undefined | null): string {
  const norm = normalizeIban(iban);
  return norm.replace(/(.{4})(?=.)/g, '$1 ');
}

export function normalizeIfIban(raw: string): string {
  const compact = normalizeIban(raw);
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(compact)) {
    return compact;
  }
  return raw.trim();
}

/**
 * Normalizes text for search/matching:
 * strips accents/diacritics, converts to lowercase, and collapses whitespace.
 */
export function normalizeSearchText(text: string | undefined | null): string {
  if (!text) return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function toCleanMerchantName(raw: string): string {
  const cleaned = raw
    .replace(/\s+/g, ' ')
    .replace(/\b(S\.?A\.?|S\.?R\.?L\.?|S\.?P\.?R\.?L\.?|B\.?V\.?|N\.?V\.?|ASBL)\b/gi, '')
    .trim();
  if (!cleaned) return '';
  return cleaned
    .toLowerCase()
    .replace(
      /(^|[\s\-/'])([a-zà-öø-ÿ])/g,
      (_, sep: string, char: string) => sep + char.toUpperCase(),
    );
}

export function isValidRegex(pattern: string): boolean {
  try {
    new RegExp(pattern, 'i');
    return true;
  } catch {
    return false;
  }
}

export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function generateShortId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function detectCsvDelimiter(text: string): ';' | ',' {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const semicolons = (firstLine.match(/;/g) ?? []).length;
  const commas = (firstLine.match(/,/g) ?? []).length;
  return semicolons >= commas ? ';' : ',';
}
