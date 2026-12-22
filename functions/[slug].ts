import { ensureSchema, getSql, type Env } from './_lib/db';
import { RESERVED_SLUGS } from './_lib/utils';

interface RedirectRow {
  original_url: string;
}

/**
 * Dynamic redirect handler for /:slug.
 * Looks up the slug in Neon, atomically increments clicks by 1, and returns
 * a 302 redirect to original_url. Redirects to /?notfound=<slug> if absent.
 */
export const onRequestGet: PagesFunction<Env> = async ({
  params,
  request,
  env,
  next,
}) => {
  const rawSlug = params.slug;
  const slug = Array.isArray(rawSlug) ? rawSlug[0] : rawSlug;

  if (!slug) {
    return next();
  }

  const normalizedSlug = slug.trim().toLowerCase();
  if (!normalizedSlug || RESERVED_SLUGS.has(normalizedSlug)) {
    return next();
  }

  const origin = new URL(request.url).origin;
  const notFoundRedirect = `${origin}/?notfound=${encodeURIComponent(slug)}`;

  const sql = getSql(env);
  if (!sql) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: notFoundRedirect,
        'Cache-Control': 'no-store',
      },
    });
  }

  try {
    await ensureSchema(sql);

    const rows = (await sql`
      UPDATE links
      SET clicks = clicks + 1
      WHERE slug = ${normalizedSlug}
      RETURNING original_url;
    `) as RedirectRow[];

    if (rows.length === 0 || !rows[0].original_url) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: notFoundRedirect,
          'Cache-Control': 'no-store',
        },
      });
    }

    return new Response(null, {
      status: 302,
      headers: {
        Location: rows[0].original_url,
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  } catch (err) {
    console.error('Redirect error for slug:', normalizedSlug, err);
    return new Response(null, {
      status: 302,
      headers: {
        Location: notFoundRedirect,
        'Cache-Control': 'no-store',
      },
    });
  }
};
