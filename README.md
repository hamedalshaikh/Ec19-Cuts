# Ec19 Cuts

Minimal, domain-agnostic URL shortener & QR code generator built with **React 18 + Vite + Tailwind CSS**, **Cloudflare Pages Functions**, and **Neon PostgreSQL**.

## Features

- **Zero-setup Neon DB**: Auto-creates the `links` table once per cold start via `ensureSchema(sql)`.
- **Graceful local fallback**: Automatically falls back to `localStorage` if `DATABASE_URL` is missing (HTTP `503 { fallback: true }`).
- **No-login ownership & 2-link limit**: Tracks `owner_id` (plus hashed `CF-Connecting-IP` fallback), enforces max `2` active links on both client and server, and protects deletion with a Web Crypto `delete_token`.
- **Real server-side redirects**: `functions/[slug].ts` atomically increments `clicks` and returns a `302` redirect (or `/?notfound=<slug>` if absent).
- **Privacy by default**: `GET /api/links` never lists all database rows.
- **PWA ready**: Installable via Chrome and Safari Add to Home Screen with dark theme icons and mobile zoom/overscroll guards.

## Local Development

```bash
npm install
npm run dev
```

Without `DATABASE_URL`, the app runs seamlessly in local preview mode using `localStorage`.

To run TypeScript checks and build:

```bash
npm run typecheck
npm run build
```

## Cloudflare Pages Deployment

1. Push this project folder to a GitHub repository.
2. Go to **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
3. Select the repository and configure the build settings:
   - **Framework preset**: `Vite`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
4. Add your Neon PostgreSQL **pooled** connection string:
   - **Settings → Environment variables → Production (and Preview)**
   - Add Secret: `DATABASE_URL` = `postgresql://USER:PASSWORD@HOST-pooler.REGION.aws.neon.tech/neondb?sslmode=require`
5. Trigger a deploy (or redeploy after adding `DATABASE_URL`). Cloudflare automatically detects and deploys `functions/` alongside `dist/` using `public/_routes.json`.

## Connecting `ec.pntr.dev` via CNAME

1. In Cloudflare Pages, open your project → **Custom domains → Set up a custom domain**.
2. Enter `ec.pntr.dev` and follow the prompt.
3. In your `pntr.dev` DNS manager, create a **CNAME** record:
   - **Type**: `CNAME`
   - **Name**: `ec`
   - **Target**: `<your-project>.pages.dev` (shown by Cloudflare Pages)
4. Wait for DNS propagation and SSL activation. Because Ec19 Cuts detects `window.location.origin` and `window.location.hostname` dynamically, it will automatically use `ec.pntr.dev/` with zero code changes.
