export const MAX_LINKS_PER_OWNER = 10;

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
  'icon-maskable-512.png',
  'apple-touch-icon.png',
  'sw.js',
  '_headers',
  '_routes.json',
  '_redirects',
  'index.html',
]);

const SLUG_REGEX = /^[a-z0-9][a-z0-9_-]{1,31}$/;
const SLUG_ALPHABET = 'abcdefghijkmnopqrstuvwxyz23456789';

const PRIVATE_HOST_REGEX =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|0\.0\.0\.0|\[::1?\]|.*\.local|.*\.internal)$/i;

const BLOCKED_BOT_UA_REGEX =
  /(gptbot|chatgpt-user|oai-searchbot|ccbot|claudebot|anthropic-ai|google-extended|perplexitybot|bytespider|amazonbot|meta-externalagent|applebot-extended|scrapy|httrack|wget)/i;

// Lightweight per-isolate sliding-window rate limiter (complements Cloudflare Edge WAF)
const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(
  key: string,
  maxRequests = 12,
  windowMs = 60_000
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const timestamps = (rateBuckets.get(key) ?? []).filter((t) => t > cutoff);

  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(key, timestamps);
    return { allowed: false, retryAfterSec };
  }

  timestamps.push(now);
  rateBuckets.set(key, timestamps);

  // Prevent unbounded memory growth inside a long-lived isolate
  if (rateBuckets.size > 5000) {
    for (const [k, list] of rateBuckets.entries()) {
      const fresh = list.filter((t) => t > cutoff);
      if (fresh.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, fresh);
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}

export function isBlockedBot(request: Request): boolean {
  const ua = request.headers.get('User-Agent') || '';
  return BLOCKED_BOT_UA_REGEX.test(ua);
}

export function isSameOriginRequest(request: Request): boolean {
  const originHeader = request.headers.get('Origin');
  const secFetchSite = request.headers.get('Sec-Fetch-Site');

  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }
  if (!originHeader) {
    return true;
  }
  try {
    const reqOrigin = new URL(request.url).origin;
    return originHeader === reqOrigin;
  } catch {
    return false;
  }
}

/**
 * Standard JSON response helper with no-store caching and security headers.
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
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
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
 * Validates and normalizes a destination URL.
 * Blocks dangerous schemes, local/private networks, and self-redirect loops.
 */
export function normalizeDestinationUrl(
  raw: string,
  currentHostname?: string
): {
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
    if (PRIVATE_HOST_REGEX.test(parsed.hostname)) {
      return { url: null, error: 'Private or local addresses are not allowed.' };
    }
    if (
      currentHostname &&
      parsed.hostname.toLowerCase() === currentHostname.toLowerCase()
    ) {
      return { url: null, error: 'Cannot shorten a link pointing to this domain.' };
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
        'Slug must be 2–32 characters (lowercase letters, numbers, hyphens, or underscores).',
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
