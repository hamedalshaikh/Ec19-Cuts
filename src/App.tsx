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
    <div className="app-scroll-lock ambient-canvas text-slate-900">
      <div className="mx-auto flex min-h-full w-full max-w-[476px] flex-col px-5 py-12 sm:py-16">
        <main className="w-full">
          {/* Vibrant Brand Header Lockup */}
          <header className="mb-10 flex flex-col items-center text-center">
            <div className="inline-flex items-center justify-center gap-3.5 select-none">
              <svg
                viewBox="0 0 64 64"
                className="h-[48px] w-[48px] shrink-0 rounded-[14px] shadow-[0_10px_24px_-8px_rgba(79,70,229,0.45)]"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="ec19-icon-bg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#1e1b4b" />
                    <stop offset="100%" stopColor="#0f172a" />
                  </linearGradient>
                </defs>
                <rect width="64" height="64" fill="url(#ec19-icon-bg)" />
                <circle cx="30" cy="32.5" r="15.5" stroke="#ffffff" strokeWidth="5.4" fill="none" />
                <path d="M30 18.6 A13.9 13.9 0 0 1 43.9 32.5 L30 32.5 Z" fill="#e0e7ff" />
                <path
                  d="M33.6 29.4 V26.6 A2.7 2.7 0 0 1 39 26.6 V29.4"
                  stroke="#1e1b4b"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  fill="none"
                />
                <circle cx="42.8" cy="20.6" r="4.4" fill="#c7d2fe" />
                <circle cx="44" cy="44" r="9.2" fill="#0f172a" />
                <line x1="40.6" y1="46.4" x2="50.4" y2="40.2" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
                <line x1="40.6" y1="41.6" x2="50.4" y2="47.8" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
                <circle cx="39.4" cy="41" r="2.5" fill="#0f172a" stroke="#ffffff" strokeWidth="2" />
                <circle cx="39.4" cy="47" r="2.5" fill="#0f172a" stroke="#ffffff" strokeWidth="2" />
              </svg>

              <h1 className="text-[32px] leading-none tracking-[-0.035em] sm:text-[35px]">
                <span className="font-bold text-slate-950">Ec19</span>{' '}
                <span className="bg-gradient-to-r from-indigo-600 to-violet-500 bg-clip-text font-semibold text-transparent">
                  Cuts
                </span>
              </h1>
            </div>

            {/* Crisp Floating Brand Pills */}
            <div className="mt-7 flex flex-wrap items-center justify-center gap-2 select-none">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white px-3.5 py-1.5 text-[11px] font-medium text-slate-700 shadow-[0_2px_6px_rgba(15,23,42,0.04)]">
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/>
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/>
                  <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"/>
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/>
                </svg>
                Google
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white px-3.5 py-1.5 text-[11px] font-medium text-slate-700 shadow-[0_2px_6px_rgba(15,23,42,0.04)]">
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#F38020" d="M16.51 16.43c.16-.54.1-.98-.14-1.3-.23-.31-.62-.49-1.1-.51l-8.9-.12a.15.15 0 0 1-.12-.07.17.17 0 0 1-.02-.14.22.22 0 0 1 .2-.15l8.98-.12c1.06-.05 2.2-.91 2.6-1.95l.51-1.34a.42.42 0 0 0 .02-.22A5.86 5.86 0 0 0 7.05 9.15a2.62 2.62 0 0 0-1.85-.51 2.67 2.67 0 0 0-2.4 2.13c-.03.16-.04.33-.04.5A3.75 3.75 0 0 0 0 14.92a3.7 3.7 0 0 0 .04.56.18.18 0 0 0 .18.16h15.9a.22.22 0 0 0 .2-.15l.19-.66z"/>
                  <path fill="#FAAD3F" d="M19.37 11.42c-.08 0-.16 0-.24.01a.15.15 0 0 0-.13.1l-.35 1.2c-.16.54-.1.98.14 1.3.23.31.62.49 1.1.51l1.9.12a.15.15 0 0 1 .12.07.17.17 0 0 1 .02.14.22.22 0 0 1-.2.15l-1.98.12c-1.06.05-2.2.91-2.6 1.95l-.14.37a.11.11 0 0 0 .1.15h6.55a.18.18 0 0 0 .18-.13 4.35 4.35 0 0 0-4.47-5.06z"/>
                </svg>
                Cloudflare
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white px-3.5 py-1.5 text-[11px] font-medium text-slate-700 shadow-[0_2px_6px_rgba(15,23,42,0.04)]">
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <defs>
                    <linearGradient id="neon-frame-grad" x1="2" y1="2" x2="18" y2="22" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#00E5FF"/>
                      <stop offset="100%" stopColor="#34E89E"/>
                    </linearGradient>
                  </defs>
                  <path
                    d="M18.4 3.5H6A2.5 2.5 0 0 0 3.5 6v12A2.5 2.5 0 0 0 6 20.5h6.6"
                    stroke="url(#neon-frame-grad)"
                    strokeWidth="3.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M12.6 20.5v-9.4a1.1 1.1 0 0 1 1.95-.68l4.2 5.45a1.1 1.1 0 0 0 1.95-.68V6A2.5 2.5 0 0 0 18.2 3.5"
                    stroke="#61F94E"
                    strokeWidth="3.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                Neon
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white px-3.5 py-1.5 text-[11px] font-medium text-slate-700 shadow-[0_2px_6px_rgba(15,23,42,0.04)]">
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4f46e5" d="M5.5 3.2 19.2 11a.9.9 0 0 1-.1 1.6l-6.1 2.2-2.2 6.1a.9.9 0 0 1-1.6.1L4.2 4.3a.9.9 0 0 1 1.3-1.1z"/>
                  <circle cx="17.5" cy="17.5" r="2.5" fill="#7c3aed"/>
                </svg>
                Pntr.Dev
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white px-3.5 py-1.5 text-[11px] font-medium text-slate-700 shadow-[0_2px_6px_rgba(15,23,42,0.04)]">
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#181717" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/>
                </svg>
                GitHub
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white px-3.5 py-1.5 text-[11px] font-medium text-slate-700 shadow-[0_2px_6px_rgba(15,23,42,0.04)]">
                <svg className="-mt-[1px] h-[14px] w-[14px] shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#0f172a" d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/>
                </svg>
                Apple
              </span>
            </div>

            {fallbackMode && (
              <div className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3.5 py-1 text-xs font-medium text-amber-800">
                <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
                Local mode
              </div>
            )}
          </header>

          {/* Not Found Banner */}
          {notFoundSlug && (
            <div
              role="alert"
              className="mb-5 flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-sm"
            >
              <span className="truncate font-mono font-medium">
                {hostname}/{notFoundSlug} not found
              </span>
              <button
                type="button"
                onClick={() => setNotFoundSlug(null)}
                aria-label="Dismiss"
                className="rounded-lg p-1 text-amber-700 transition hover:bg-amber-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Vibrant Elevated Shortener Card */}
          <section className="overflow-hidden rounded-[28px] border border-indigo-100 bg-white shadow-[0_4px_20px_rgba(15,23,42,0.04),0_20px_50px_-15px_rgba(79,70,229,0.14)]">
            <div className="h-1 w-full bg-gradient-to-r from-indigo-500 via-violet-500 to-sky-400" />
            <form onSubmit={handleSubmit} className="space-y-4 p-6 sm:p-7" noValidate>
              <div className="group relative flex items-center">
                <Link2 className="pointer-events-none absolute left-4 h-4 w-4 text-slate-400 transition group-focus-within:text-indigo-500" />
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
                  className="w-full rounded-2xl border border-slate-200/80 bg-slate-50/90 py-3.5 pl-11 pr-4 text-base text-slate-900 placeholder-slate-400 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-4 focus:ring-indigo-500/15 disabled:cursor-not-allowed disabled:opacity-50"
                />
              </div>

              <div className="flex items-stretch overflow-hidden rounded-2xl border border-slate-200/80 bg-slate-50/90 transition focus-within:border-indigo-500 focus-within:bg-white focus-within:ring-4 focus-within:ring-indigo-500/15">
                <span className="flex shrink-0 items-center border-r border-slate-200/80 bg-indigo-50/70 px-3.5 font-mono text-[13px] font-semibold text-indigo-700">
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
                  className="min-w-0 flex-1 bg-transparent px-3.5 py-3.5 font-mono text-base text-slate-900 placeholder-slate-400 outline-none disabled:cursor-not-allowed disabled:opacity-50"
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-center gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" />
                  <span>{error}</span>
                </div>
              )}

              {isLimitReached && (
                <p className="pt-0.5 text-center text-xs font-medium text-indigo-700">
                  {LIMIT_MESSAGE}
                </p>
              )}

              <button
                type="submit"
                disabled={isSubmitting || isLimitReached}
                className="mt-1 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#4f46e5] via-[#5b50f0] to-[#7c3aed] px-5 py-3.5 text-[14px] font-semibold tracking-[0.01em] text-white shadow-[0_10px_26px_-8px_rgba(79,70,229,0.55)] transition hover:brightness-105 active:scale-[0.985] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:bg-none disabled:text-slate-500 disabled:shadow-none"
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

              <p className="pt-2 text-center text-[12px] font-medium text-slate-400 select-none">
                Powered by{' '}
                <span className="font-semibold text-slate-950">HematiteLabs</span>
              </p>
            </form>
          </section>

          {/* Crisp Colorful My Links Section */}
          <section className="mt-10">
            <div className="mb-3.5 flex items-center justify-between px-1.5">
              <h2 className="text-[13px] font-semibold text-slate-800">
                My Links
              </h2>
              <span className="rounded-full border border-indigo-200/80 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-indigo-700">
                {links.length}/{MAX_LINKS}
              </span>
            </div>

            {links.length === 0 ? (
              <div className="rounded-[24px] border border-dashed border-indigo-200/80 bg-white/75 px-6 py-10 text-center">
                <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-500">
                  <QrCode className="h-5 w-5" />
                </div>
                <p className="text-[13px] font-medium text-slate-500">
                  No links yet
                </p>
              </div>
            ) : (
              <ul className="space-y-3.5">
                {links.map((link) => {
                  const isCopied = copiedSlug === link.slug;
                  const isDeleting = deletingSlug === link.slug;
                  return (
                    <li
                      key={link.slug}
                      className="rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_rgba(15,23,42,0.04)] transition hover:border-indigo-200"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <a
                          href={getShortUrl(link.slug)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="truncate font-mono text-[15px] font-bold tracking-[-0.015em] text-indigo-600 transition hover:text-violet-600"
                        >
                          {getDisplayShortUrl(link.slug)}
                        </a>
                        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-emerald-700">
                          <MousePointerClick className="h-3 w-3 text-emerald-600" />
                          {link.clicks}
                        </span>
                      </div>

                      <p
                        className="mt-1.5 truncate text-[12px] text-slate-500"
                        title={link.original_url}
                      >
                        {link.original_url}
                      </p>

                      <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-3.5">
                        <button
                          type="button"
                          onClick={() => void handleCopy(link)}
                          className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition active:scale-[0.98] sm:flex-none ${
                            isCopied
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-slate-200/80 bg-slate-50 text-slate-700 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700'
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
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200/80 bg-slate-50 px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition hover:border-violet-200 hover:bg-violet-50 hover:text-violet-700 active:scale-[0.98] sm:flex-none"
                        >
                          <QrCode className="h-3.5 w-3.5" />
                          QR
                        </button>

                        <a
                          href={link.localOnly ? link.original_url : getShortUrl(link.slug)}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="Open link"
                          className="inline-flex items-center justify-center rounded-xl border border-slate-200/80 bg-slate-50 p-2.5 text-slate-700 transition hover:border-sky-200 hover:bg-sky-50 hover:text-sky-700 active:scale-[0.98]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>

                        <button
                          type="button"
                          onClick={() => void handleDelete(link)}
                          disabled={isDeleting}
                          aria-label={`Delete ${link.slug}`}
                          className="ml-auto inline-flex items-center justify-center rounded-xl border border-slate-200/80 bg-white p-2.5 text-slate-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 active:scale-[0.98] disabled:opacity-50"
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

      {/* Vibrant QR Modal */}
      {qrLink && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-5 backdrop-blur-lg"
          onClick={() => setQrLink(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="qr-modal-title"
        >
          <div
            className="w-full max-w-[328px] overflow-hidden rounded-[28px] border border-indigo-100 bg-white shadow-[0_32px_70px_-14px_rgba(15,23,42,0.28)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-1 w-full bg-gradient-to-r from-indigo-500 via-violet-500 to-sky-400" />
            <div className="p-6">
              <div className="mb-5 flex items-center justify-between gap-3">
                <p
                  id="qr-modal-title"
                  className="truncate font-mono text-sm font-bold text-indigo-600"
                >
                  {getDisplayShortUrl(qrLink.slug)}
                </p>
                <button
                  type="button"
                  onClick={() => setQrLink(null)}
                  aria-label="Close"
                  className="rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-900"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div
                ref={qrWrapperRef}
                className="mx-auto flex items-center justify-center rounded-2xl border border-indigo-100 bg-indigo-50/30 p-5"
              >
                <QRCodeCanvas
                  value={qrLink.localOnly ? qrLink.original_url : getShortUrl(qrLink.slug)}
                  size={212}
                  level="H"
                  includeMargin={false}
                  bgColor="#ffffff"
                  fgColor="#0f172a"
                />
              </div>

              <div className="mt-5 flex gap-2.5">
                <button
                  type="button"
                  onClick={handleDownloadQr}
                  className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#4f46e5] via-[#5b50f0] to-[#7c3aed] px-4 py-3 text-sm font-semibold text-white shadow-[0_8px_20px_-6px_rgba(79,70,229,0.5)] transition hover:brightness-105 active:scale-[0.985]"
                >
                  <Download className="h-4 w-4" />
                  Download PNG
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy(qrLink)}
                  className="flex items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-slate-700 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 active:scale-[0.985]"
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
        </div>
      )}

      {/* Vibrant Floating Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-7 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white shadow-[0_12px_30px_-6px_rgba(79,70,229,0.4)]"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
