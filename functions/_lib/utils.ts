export const MAX_LINKS_PER_OWNER = 2;

export const RESERVED_SLUGS = new Set([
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

const SLUG_REGEX = /^[a-z0-9][a-z0-9_-]{1,31}$/;
const SLUG_ALPHABET = 'abcdefghijkmnopqrstuvwxyz23456789';

/**
 * Standard JSON response helper with no-store caching for API routes.
 */
export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

/**
 * Generates a cryptographically secure hex token using Web Crypto API
 * (Cloudflare Workers compatible).
 */
export function generateDeleteToken(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Generates a readable random slug using Web Crypto API.
 */
export function generateSlug(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += SLUG_ALPHABET[bytes[i] % SLUG_ALPHABET.length];
  }
  return out;
}

/**
 * Hashes an input string using Web Crypto SHA-256 (returns lowercase hex).
 */
export async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(hashBuffer), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

/**
 * Validates and normalizes a destination URL. Accepts http:// and https:// only.
 */
export function normalizeDestinationUrl(raw: string): {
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
    if (candidate.length > 2048) {
      return { url: null, error: 'URL is too long (max 2048 characters).' };
    }
    return { url: parsed.toString() };
  } catch {
    return { url: null, error: 'Please enter a valid URL.' };
  }
}

/**
 * Validates a custom slug (lowercase alphanumeric, dashes, underscores, 2-32 chars).
 */
export function validateCustomSlug(raw: string): {
  slug: string | null;
  error?: string;
} {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) {
    return { slug: null };
  }
  if (!SLUG_REGEX.test(cleaned)) {
    return {
      slug: null,
      error:
        'Custom slug must be 2–32 characters using lowercase letters, numbers, hyphens, or underscores.',
    };
  }
  if (RESERVED_SLUGS.has(cleaned)) {
    return {
      slug: null,
      error: 'This slug is reserved. Please choose another one.',
    };
  }
  return { slug: cleaned };
}

/**
 * Derives a consistent owner_id from request body or hashed CF-Connecting-IP header.
 */
export async function resolveOwnerId(
  request: Request,
  bodyOwnerId: unknown
): Promise<string> {
  if (typeof bodyOwnerId === 'string') {
    const cleaned = bodyOwnerId.trim();
    if (/^[a-zA-Z0-9_-]{8,128}$/.test(cleaned)) {
      return cleaned;
    }
  }
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown-client';
  const digest = await sha256Hex(`ec19-cuts-owner:${ip}`);
  return `ip_${digest.slice(0, 32)}`;
}
