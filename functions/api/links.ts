import { ensureSchema, getSql, type Env } from '../_lib/db';
import {
  MAX_LINKS_PER_OWNER,
  generateDeleteToken,
  generateSlug,
  jsonResponse,
  normalizeDestinationUrl,
  resolveOwnerId,
  validateCustomSlug,
} from '../_lib/utils';

interface CreateLinkBody {
  url?: unknown;
  slug?: unknown;
  owner_id?: unknown;
}

interface DeleteLinkBody {
  slug?: unknown;
  delete_token?: unknown;
}

interface LinkRow {
  id: number;
  slug: string;
  original_url: string;
  clicks: number;
  created_at: string;
}

interface CountRow {
  count: string | number;
}

/**
 * Never list all links from the database.
 * Only allows querying click count for a single owned link when both
 * ?slug= and ?token= (matching delete_token) are provided.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url);
  const slug = url.searchParams.get('slug')?.trim().toLowerCase();
  const token = url.searchParams.get('token')?.trim();

  if (!slug || !token) {
    return jsonResponse(
      { error: 'Listing all links is disabled for privacy.' },
      405
    );
  }

  const sql = getSql(env);
  if (!sql) {
    return jsonResponse(
      { fallback: true, error: 'Database not configured. Using local storage.' },
      503
    );
  }

  try {
    await ensureSchema(sql);
    const rows = (await sql`
      SELECT slug, clicks
      FROM links
      WHERE slug = ${slug} AND delete_token = ${token}
      LIMIT 1;
    `) as Array<{ slug: string; clicks: number }>;

    if (rows.length === 0) {
      return jsonResponse({ error: 'Link not found or unauthorized.' }, 404);
    }

    return jsonResponse({ slug: rows[0].slug, clicks: Number(rows[0].clicks ?? 0) });
  } catch (err) {
    console.error('GET /api/links error:', err);
    return jsonResponse({ error: 'Failed to retrieve link stats.' }, 500);
  }
};

/**
 * POST /api/links
 * Creates a shortened link in Neon PostgreSQL while enforcing max 2 links per owner_id.
 * Returns { fallback: true } with status 503 if DATABASE_URL is missing.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const sql = getSql(env);
  if (!sql) {
    return jsonResponse(
      { fallback: true, error: 'Database not configured. Using local storage.' },
      503
    );
  }

  let body: CreateLinkBody;
  try {
    body = (await request.json()) as CreateLinkBody;
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload.' }, 400);
  }

  const rawUrl = typeof body.url === 'string' ? body.url : '';
  const { url: originalUrl, error: urlError } = normalizeDestinationUrl(rawUrl);
  if (!originalUrl) {
    return jsonResponse({ error: urlError || 'Invalid URL.' }, 400);
  }

  const rawSlug = typeof body.slug === 'string' ? body.slug : '';
  const { slug: customSlug, error: slugError } = validateCustomSlug(rawSlug);
  if (slugError) {
    return jsonResponse({ error: slugError }, 400);
  }

  try {
    await ensureSchema(sql);

    const ownerId = await resolveOwnerId(request, body.owner_id);

    const countRows = (await sql`
      SELECT COUNT(*)::int AS count
      FROM links
      WHERE owner_id = ${ownerId};
    `) as CountRow[];

    const activeCount = Number(countRows[0]?.count ?? 0);
    if (activeCount >= MAX_LINKS_PER_OWNER) {
      return jsonResponse(
        {
          error:
            'Limit reached (2/2 links). Delete one link to create a new one.',
          limitReached: true,
        },
        403
      );
    }

    const deleteToken = generateDeleteToken(24);
    let inserted: LinkRow | null = null;

    if (customSlug) {
      const existing = (await sql`
        SELECT 1 FROM links WHERE slug = ${customSlug} LIMIT 1;
      `) as Array<Record<string, number>>;

      if (existing.length > 0) {
        return jsonResponse(
          { error: `The slug "${customSlug}" is already taken.` },
          409
        );
      }

      const rows = (await sql`
        INSERT INTO links (slug, original_url, delete_token, owner_id, clicks)
        VALUES (${customSlug}, ${originalUrl}, ${deleteToken}, ${ownerId}, 0)
        RETURNING id, slug, original_url, clicks, created_at;
      `) as LinkRow[];
      inserted = rows[0] ?? null;
    } else {
      // Retry up to 5 times in the rare event of a random slug collision
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidateSlug = generateSlug(6);
        try {
          const rows = (await sql`
            INSERT INTO links (slug, original_url, delete_token, owner_id, clicks)
            VALUES (${candidateSlug}, ${originalUrl}, ${deleteToken}, ${ownerId}, 0)
            RETURNING id, slug, original_url, clicks, created_at;
          `) as LinkRow[];
          if (rows[0]) {
            inserted = rows[0];
            break;
          }
        } catch (insertErr: unknown) {
          const message =
            insertErr instanceof Error ? insertErr.message : String(insertErr);
          const code =
            typeof insertErr === 'object' && insertErr !== null && 'code' in insertErr
              ? String((insertErr as { code?: unknown }).code)
              : '';
          if (code === '23505' || message.toLowerCase().includes('unique')) {
            continue;
          }
          throw insertErr;
        }
      }
    }

    if (!inserted) {
      return jsonResponse(
        { error: 'Could not generate a unique slug. Please try again.' },
        500
      );
    }

    return jsonResponse(
      {
        id: inserted.id,
        slug: inserted.slug,
        original_url: inserted.original_url,
        clicks: Number(inserted.clicks ?? 0),
        created_at: inserted.created_at,
        delete_token: deleteToken,
        fallback: false,
      },
      201
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === '23505' || message.toLowerCase().includes('unique')) {
      return jsonResponse(
        { error: 'That custom slug is already taken. Please try another.' },
        409
      );
    }
    console.error('POST /api/links error:', err);
    return jsonResponse({ error: 'Database error while creating link.' }, 500);
  }
};

/**
 * DELETE /api/links
 * Requires matching slug and delete_token.
 * Returns { fallback: true } with status 503 if DATABASE_URL is missing.
 */
export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const sql = getSql(env);
  if (!sql) {
    return jsonResponse(
      { fallback: true, error: 'Database not configured. Using local storage.' },
      503
    );
  }

  let slug = '';
  let deleteToken = '';

  const reqUrl = new URL(request.url);
  slug = reqUrl.searchParams.get('slug')?.trim().toLowerCase() || '';
  deleteToken = reqUrl.searchParams.get('delete_token')?.trim() || '';

  if (!slug || !deleteToken) {
    try {
      const body = (await request.json()) as DeleteLinkBody;
      if (typeof body.slug === 'string') slug = body.slug.trim().toLowerCase();
      if (typeof body.delete_token === 'string') {
        deleteToken = body.delete_token.trim();
      }
    } catch {
      // Body optional if passed via query params
    }
  }

  if (!slug || !deleteToken) {
    return jsonResponse(
      { error: 'Both slug and delete_token are required.' },
      400
    );
  }

  try {
    await ensureSchema(sql);

    const rows = (await sql`
      DELETE FROM links
      WHERE slug = ${slug} AND delete_token = ${deleteToken}
      RETURNING slug;
    `) as Array<{ slug: string }>;

    if (rows.length === 0) {
      return jsonResponse(
        { error: 'Link not found or invalid delete token.' },
        404
      );
    }

    return jsonResponse({ deleted: true, slug: rows[0].slug });
  } catch (err) {
    console.error('DELETE /api/links error:', err);
    return jsonResponse({ error: 'Database error while deleting link.' }, 500);
  }
};
