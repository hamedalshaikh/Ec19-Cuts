import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Link2,
  Loader2,
  MousePointerClick,
  QrCode,
  Scissors,
  Trash2,
  X,
} from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import type { ApiErrorResponse, SavedLink } from './types';
import {
  MAX_LINKS,
  generateLocalSlug,
  generateLocalToken,
  getOrCreateOwnerId,
  loadSavedLinks,
  saveLinks,
  validateClientSlug,
  validateClientUrl,
} from './lib/storage';

const LIMIT_MESSAGE = 'Limit reached (2/2). Delete a link to add another.';

export default function App() {
  const [origin] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.origin : ''
  );
  const [hostname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.hostname : 'ec.pntr.dev'
  );
  const [ownerId] = useState<string>(() =>
    typeof window !== 'undefined' ? getOrCreateOwnerId() : ''
  );

  const [links, setLinks] = useState<SavedLink[]>(() =>
    typeof window !== 'undefined' ? loadSavedLinks() : []
  );
  const [destinationUrl, setDestinationUrl] = useState('');
  const [customSlug, setCustomSlug] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notFoundSlug, setNotFoundSlug] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deletingSlug, setDeletingSlug] = useState<string | null>(null);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [qrLink, setQrLink] = useState<SavedLink | null>(null);
  const [fallbackMode, setFallbackMode] = useState(false);

  const qrWrapperRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const isLimitReached = links.length >= MAX_LINKS;

  const showToast = (message: string) => {
    setToast(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 2400);
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const missing = params.get('notfound');
    if (missing) {
      setNotFoundSlug(missing);
      params.delete('notfound');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const remoteLinks = links.filter((l) => !l.localOnly && l.delete_token);
    if (remoteLinks.length === 0) return;

    const syncCounts = async () => {
      let changed = false;
      const updated = await Promise.all(
        links.map(async (link) => {
          if (link.localOnly || !link.delete_token) return link;
          try {
            const res = await fetch(
              `/api/links?slug=${encodeURIComponent(link.slug)}&token=${encodeURIComponent(link.delete_token)}`,
              { cache: 'no-store' }
            );
            if (res.status === 503) {
              if (!cancelled) setFallbackMode(true);
              return link;
            }
            if (!res.ok) return link;
            const data = (await res.json()) as { clicks?: number };
            if (
              typeof data.clicks === 'number' &&
              data.clicks !== link.clicks
            ) {
              changed = true;
              return { ...link, clicks: data.clicks };
            }
          } catch {
            // Silent ignore during offline/local preview
          }
          return link;
        })
      );

      if (!cancelled && changed) {
        setLinks(updated);
        saveLinks(updated);
      }
    };

    void syncCounts();
    return () => {
      cancelled = true;
    };
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!qrLink) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQrLink(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [qrLink]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const getShortUrl = (slug: string) => `${origin}/${slug}`;
  const getDisplayShortUrl = (slug: string) => `${hostname}/${slug}`;

  const createLocalFallbackLink = (normalizedUrl: string, cleanSlug: string | null) => {
    let slug = cleanSlug || generateLocalSlug(6);
    if (links.some((l) => l.slug === slug)) {
      if (cleanSlug) {
        setError(`"${cleanSlug}" is already in use.`);
        return;
      }
      slug = generateLocalSlug(7);
    }

    const newLink: SavedLink = {
      id: `local_${Date.now()}`,
      slug,
      original_url: normalizedUrl,
      clicks: 0,
      created_at: new Date().toISOString(),
      delete_token: generateLocalToken(),
      localOnly: true,
    };

    const next = [newLink, ...links].slice(0, MAX_LINKS);
    setLinks(next);
    saveLinks(next);
    setFallbackMode(true);
    setDestinationUrl('');
    setCustomSlug('');
    setQrLink(newLink);
    showToast('Link created');
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setNotFoundSlug(null);

    if (isLimitReached) {
      setError(LIMIT_MESSAGE);
      return;
    }

    const urlCheck = validateClientUrl(destinationUrl);
    if (!urlCheck.url) {
      setError(urlCheck.error || 'Enter a valid URL.');
      return;
    }

    const slugCheck = validateClientSlug(customSlug);
    if (slugCheck.error) {
      setError(slugCheck.error);
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch('/api/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: urlCheck.url,
          slug: slugCheck.slug ?? '',
          owner_id: ownerId,
        }),
      });

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        createLocalFallbackLink(urlCheck.url, slugCheck.slug);
        return;
      }

      const data = (await response.json()) as Partial<SavedLink> & ApiErrorResponse;

      if (response.status === 503 && data.fallback) {
        createLocalFallbackLink(urlCheck.url, slugCheck.slug);
        return;
      }

      if (!response.ok) {
        setError(data.error || 'Could not shorten link.');
        return;
      }

      if (!data.slug || !data.original_url || !data.delete_token) {
        setError('Unexpected response. Try again.');
        return;
      }

      const created: SavedLink = {
        id: data.id ?? data.slug,
        slug: data.slug,
        original_url: data.original_url,
        clicks: Number(data.clicks ?? 0),
        created_at: data.created_at ?? new Date().toISOString(),
        delete_token: data.delete_token,
        localOnly: false,
      };

      const next = [created, ...links.filter((l) => l.slug !== created.slug)].slice(
        0,
        MAX_LINKS
      );
      setLinks(next);
      saveLinks(next);
      setFallbackMode(false);
      setDestinationUrl('');
      setCustomSlug('');
      setQrLink(created);
      showToast('Created');
    } catch {
      createLocalFallbackLink(urlCheck.url, slugCheck.slug);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopy = async (link: SavedLink) => {
    const fullUrl = getShortUrl(link.slug);
    try {
      await navigator.clipboard.writeText(fullUrl);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = fullUrl;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }

    setCopiedSlug(link.slug);
    if (copyTimerRef.current) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedSlug(null);
    }, 1800);
    showToast('Copied');
  };

  const handleDelete = async (link: SavedLink) => {
    setDeletingSlug(link.slug);
    setError(null);

    try {
      if (!link.localOnly) {
        const res = await fetch('/api/links', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            slug: link.slug,
            delete_token: link.delete_token,
          }),
        });

        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const data = (await res.json()) as ApiErrorResponse;
          if (!res.ok && res.status !== 404 && !data.fallback) {
            setError(data.error || 'Could not delete link.');
            return;
          }
          if (res.status === 503 && data.fallback) {
            setFallbackMode(true);
          }
        }
      }

      const next = links.filter((l) => l.slug !== link.slug);
      setLinks(next);
      saveLinks(next);
      if (qrLink?.slug === link.slug) {
        setQrLink(null);
      }
      showToast('Deleted');
    } catch {
      const next = links.filter((l) => l.slug !== link.slug);
      setLinks(next);
      saveLinks(next);
      if (qrLink?.slug === link.slug) {
        setQrLink(null);
      }
      showToast('Deleted');
    } finally {
      setDeletingSlug(null);
    }
  };

  const handleDownloadQr = () => {
    if (!qrLink || !qrWrapperRef.current) return;
    const canvas = qrWrapperRef.current.querySelector('canvas');
    if (!canvas) return;

    const pngUrl = canvas.toDataURL('image/png');
    const anchor = document.createElement('a');
    anchor.href = pngUrl;
    anchor.download = `ec19-cuts-${qrLink.slug}.png`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    showToast('Saved');
  };

  return (
    <div className="app-scroll-lock bg-white text-zinc-950">
      <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-start px-4 py-10 sm:py-14">
        <main className="w-full">
          {/* Ultra-Minimal Header */}
          <header className="mb-8 text-center">
            <div className="mx-auto mb-3.5 h-16 w-16 overflow-hidden rounded-[18px] shadow-[0_6px_22px_rgba(0,0,0,0.08)]">
              <img
                src="/icon-192.png"
                alt="Ec19 Cuts"
                className="h-full w-full object-cover"
                draggable={false}
              />
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-950">
              Ec19 Cuts
            </h1>
            <p className="mt-1 text-xs font-medium text-zinc-500">
              Powered by{' '}
              <span className="font-semibold text-zinc-900">HematiteLabs</span>
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 select-none">
              {['Google', 'Cloudflare', 'Neon', 'Pntr.Dev'].map((name) => (
                <span
                  key={name}
                  className="rounded-full border border-zinc-200/80 bg-zinc-50 px-2.5 py-0.5 text-[11px] font-medium text-zinc-600"
                >
                  {name}
                </span>
              ))}
            </div>
            {fallbackMode && (
              <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800">
                <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
                Local mode
              </div>
            )}
          </header>

          {/* Not Found Banner */}
          {notFoundSlug && (
            <div
              role="alert"
              className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900"
            >
              <span className="truncate font-mono font-medium">
                {hostname}/{notFoundSlug} not found
              </span>
              <button
                type="button"
                onClick={() => setNotFoundSlug(null)}
                aria-label="Dismiss"
                className="rounded-md p-0.5 text-amber-700 transition hover:bg-amber-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Clean Shortener Card */}
          <section className="rounded-3xl border border-zinc-200/90 bg-white p-4 shadow-[0_2px_18px_rgba(0,0,0,0.04)] sm:p-5">
            <form onSubmit={handleSubmit} className="space-y-3" noValidate>
              <div className="relative flex items-center">
                <Link2 className="pointer-events-none absolute left-3.5 h-4 w-4 text-zinc-400" />
                <input
                  id="destination-url"
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="https://example.com"
                  aria-label="Destination URL"
                  value={destinationUrl}
                  onChange={(e) => {
                    setDestinationUrl(e.target.value);
                    if (error) setError(null);
                  }}
                  disabled={isSubmitting || isLimitReached}
                  className="w-full rounded-2xl border border-zinc-200 bg-zinc-50/80 py-3 pl-10 pr-3.5 text-base text-zinc-950 placeholder-zinc-400 outline-none transition focus:border-zinc-900 focus:bg-white focus:ring-2 focus:ring-zinc-900/10 disabled:cursor-not-allowed disabled:opacity-50"
                />
              </div>

              <div className="flex items-stretch overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-50/80 transition focus-within:border-zinc-900 focus-within:bg-white focus-within:ring-2 focus-within:ring-zinc-900/10">
                <span className="flex shrink-0 items-center border-r border-zinc-200 bg-zinc-100/80 px-3 font-mono text-sm text-zinc-600">
                  {hostname}/
                </span>
                <input
                  id="custom-slug"
                  type="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={32}
                  placeholder="slug"
                  aria-label="Custom slug"
                  value={customSlug}
                  onChange={(e) => {
                    setCustomSlug(e.target.value.replace(/\s+/g, '-').toLowerCase());
                    if (error) setError(null);
                  }}
                  disabled={isSubmitting || isLimitReached}
                  className="min-w-0 flex-1 bg-transparent px-3 py-3 font-mono text-base text-zinc-950 placeholder-zinc-400 outline-none disabled:cursor-not-allowed disabled:opacity-50"
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2 text-sm text-red-700"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-500" />
                  <span>{error}</span>
                </div>
              )}

              {isLimitReached && (
                <p className="text-center text-xs font-medium text-zinc-600">
                  {LIMIT_MESSAGE}
                </p>
              )}

              <button
                type="submit"
                disabled={isSubmitting || isLimitReached}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#141414] px-4 py-3 text-sm font-semibold text-white shadow-[0_4px_14px_rgba(0,0,0,0.14)] transition hover:bg-zinc-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-zinc-200 disabled:text-zinc-500 disabled:shadow-none"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Shortening...
                  </>
                ) : (
                  <>
                    <Scissors className="h-4 w-4" />
                    Shorten &amp; QR
                  </>
                )}
              </button>
            </form>
          </section>

          {/* My Links Feed */}
          <section className="mt-7">
            <div className="mb-3 px-1">
              <h2 className="text-sm font-semibold text-zinc-900">
                My Links ({links.length}/{MAX_LINKS})
              </h2>
            </div>

            {links.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-zinc-200 bg-zinc-50/60 px-6 py-7 text-center">
                <QrCode className="mx-auto mb-2 h-6 w-6 text-zinc-300" />
                <p className="text-sm font-medium text-zinc-500">No links yet</p>
              </div>
            ) : (
              <ul className="space-y-3">
                {links.map((link) => {
                  const isCopied = copiedSlug === link.slug;
                  const isDeleting = deletingSlug === link.slug;
                  return (
                    <li
                      key={link.slug}
                      className="rounded-2xl border border-zinc-200/90 bg-white p-4 shadow-[0_1px_8px_rgba(0,0,0,0.03)]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <a
                          href={getShortUrl(link.slug)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="truncate font-mono text-base font-bold text-zinc-950 hover:text-zinc-700"
                        >
                          {getDisplayShortUrl(link.slug)}
                        </a>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-xs font-medium text-zinc-700">
                          <MousePointerClick className="h-3 w-3 text-zinc-500" />
                          {link.clicks}
                        </span>
                      </div>
                      <p
                        className="mt-1 truncate text-xs text-zinc-500"
                        title={link.original_url}
                      >
                        {link.original_url}
                      </p>

                      <div className="mt-3 flex items-center gap-2 border-t border-zinc-100 pt-3">
                        <button
                          type="button"
                          onClick={() => void handleCopy(link)}
                          className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition sm:flex-none ${
                            isCopied
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-zinc-200 bg-zinc-50 text-zinc-800 hover:bg-zinc-100'
                          }`}
                        >
                          {isCopied ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {isCopied ? 'Copied' : 'Copy'}
                        </button>

                        <button
                          type="button"
                          onClick={() => setQrLink(link)}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-medium text-zinc-800 transition hover:bg-zinc-100 sm:flex-none"
                        >
                          <QrCode className="h-3.5 w-3.5" />
                          QR
                        </button>

                        <a
                          href={link.localOnly ? link.original_url : getShortUrl(link.slug)}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="Open link"
                          className="inline-flex items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 p-2 text-zinc-700 transition hover:bg-zinc-100"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>

                        <button
                          type="button"
                          onClick={() => void handleDelete(link)}
                          disabled={isDeleting}
                          aria-label={`Delete ${link.slug}`}
                          className="ml-auto inline-flex items-center justify-center rounded-xl border border-zinc-200 bg-white p-2 text-zinc-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                        >
                          {isDeleting ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </main>
      </div>

      {/* QR Code Modal */}
      {qrLink && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
          onClick={() => setQrLink(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="qr-modal-title"
        >
          <div
            className="w-full max-w-xs rounded-3xl border border-zinc-200 bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-2">
              <p
                id="qr-modal-title"
                className="truncate font-mono text-sm font-semibold text-zinc-950"
              >
                {getDisplayShortUrl(qrLink.slug)}
              </p>
              <button
                type="button"
                onClick={() => setQrLink(null)}
                aria-label="Close"
                className="rounded-xl p-1 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div
              ref={qrWrapperRef}
              className="mx-auto flex items-center justify-center rounded-2xl border border-zinc-100 bg-white p-4"
            >
              <QRCodeCanvas
                value={qrLink.localOnly ? qrLink.original_url : getShortUrl(qrLink.slug)}
                size={216}
                level="H"
                includeMargin={false}
                bgColor="#ffffff"
                fgColor="#141414"
              />
            </div>

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={handleDownloadQr}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-[#141414] px-3 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800"
              >
                <Download className="h-4 w-4" />
                Download PNG
              </button>
              <button
                type="button"
                onClick={() => void handleCopy(qrLink)}
                className="flex items-center justify-center rounded-2xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-zinc-800 transition hover:bg-zinc-100"
                aria-label="Copy"
              >
                {copiedSlug === qrLink.slug ? (
                  <Check className="h-4 w-4 text-emerald-600" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#141414] px-4 py-2 text-xs font-medium text-white shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
