import type { SavedLink } from '../types';

export const MAX_LINKS = 10;

const LINKS_STORAGE_KEY = 'ec19_cuts_links_v1';
const OWNER_STORAGE_KEY = 'ec19_cuts_owner_id_v1';

const LOCAL_SLUG_ALPHABET = 'abcdefghijkmnopqrstuvwxyz23456789';

const RESERVED_SLUGS = new Set([
  'api',
  'assets',
  'favicon.svg',
  'favicon.ico',
  'robots.txt',
  'sitemap.xml',
  'manifest.webmanifest',
  'icon-192.png',
  'icon-512.png',
  'apple-touch-icon.png',
  '_routes.json',
  '_redirects',
  'index.html',
]);

export function getOrCreateOwnerId(): string {
  try {
    const existing = window.localStorage.getItem(OWNER_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,128}$/.test(existing)) {
      return existing;
    }
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    const id = `own_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    window.localStorage.setItem(OWNER_STORAGE_KEY, id);
    return id;
  } catch {
    return `own_${Date.now().toString(36)}`;
  }
}

export function loadSavedLinks(): SavedLink[] {
  try {
    const raw = window.localStorage.getItem(LINKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedLink =>
          item &&
          typeof item === 'object' &&
          typeof item.slug === 'string' &&
          typeof item.original_url === 'string' &&
          typeof item.delete_token === 'string'
      )
      .slice(0, MAX_LINKS);
  } catch {
    return [];
  }
}

export function saveLinks(links: SavedLink[]): void {
  try {
    window.localStorage.setItem(
      LINKS_STORAGE_KEY,
      JSON.stringify(links.slice(0, MAX_LINKS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function generateLocalSlug(length = 6): string {
  const bytes = new Uint8Array(length);
  window.crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += LOCAL_SLUG_ALPHABET[bytes[i] % LOCAL_SLUG_ALPHABET.length];
  }
  return out;
}

export function generateLocalToken(): string {
  const bytes = new Uint8Array(24);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function validateClientUrl(raw: string): {
  url: string | null;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { url: null, error: 'Please enter a destination URL.' };
  }

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(candidate)) {
      return { url: null, error: 'Only http:// and https:// URLs are allowed.' };
    }
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { url: null, error: 'Only http:// and https:// URLs are allowed.' };
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return { url: null, error: 'Please enter a valid domain URL.' };
    }
    return { url: parsed.toString() };
  } catch {
    return { url: null, error: 'Please enter a valid URL.' };
  }
}

export function validateClientSlug(raw: string): {
  slug: string | null;
  error?: string;
} {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) {
    return { slug: null };
  }
  if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(cleaned)) {
    return {
      slug: null,
      error:
        'Slug must be 2–32 characters (lowercase letters, numbers, hyphens, or underscores).',
    };
  }
  if (RESERVED_SLUGS.has(cleaned)) {
    return {
      slug: null,
      error: 'This slug is reserved. Please pick another one.',
    };
  }
  return { slug: cleaned };
}
