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
    <div className="app-scroll-lock bg-[#fafafa] text-zinc-950">
      <div className="mx-auto flex min-h-full w-full max-w-[460px] flex-col px-5 py-12 sm:py-16">
        <main className="w-full">
          {/* Refined Minimal Header */}
          <header className="mb-10 text-center">
            <div className="mx-auto mb-5 h-[72px] w-[72px] overflow-hidden rounded-[20px] shadow-[0_8px_28px_rgba(0,0,0,0.09)]">
              <img
                src="/icon-192.png"
                alt="Ec19 Cuts"
                className="h-full w-full object-cover"
                draggable={false}
              />
            </div>

            <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.025em] text-zinc-950">
              Ec19 Cuts
            </h1>

            <p className="mt-2 text-[13px] font-normal tracking-[0.01em] text-zinc-500">
              Powered by{' '}
              <span className="font-semibold text-zinc-900">HematiteLabs</span>
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-2 select-none">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 bg-white px-3 py-1.5 text-[11px] font-medium tracking-[0.01em] text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/>
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/>
                  <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"/>
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/>
                </svg>
                Google
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 bg-white px-3 py-1.5 text-[11px] font-medium tracking-[0.01em] text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#F38020" d="M16.51 16.43c.16-.54.1-.98-.14-1.3-.23-.31-.62-.49-1.1-.51l-8.9-.12a.15.15 0 0 1-.12-.07.17.17 0 0 1-.02-.14.22.22 0 0 1 .2-.15l8.98-.12c1.06-.05 2.2-.91 2.6-1.95l.51-1.34a.42.42 0 0 0 .02-.22A5.86 5.86 0 0 0 7.05 9.15a2.62 2.62 0 0 0-1.85-.51 2.67 2.67 0 0 0-2.4 2.13c-.03.16-.04.33-.04.5A3.75 3.75 0 0 0 0 14.92a3.7 3.7 0 0 0 .04.56.18.18 0 0 0 .18.16h15.9a.22.22 0 0 0 .2-.15l.19-.66z"/>
                  <path fill="#FAAD3F" d="M19.37 11.42c-.08 0-.16 0-.24.01a.15.15 0 0 0-.13.1l-.35 1.2c-.16.54-.1.98.14 1.3.23.31.62.49 1.1.51l1.9.12a.15.15 0 0 1 .12.07.17.17 0 0 1 .02.14.22.22 0 0 1-.2.15l-1.98.12c-1.06.05-2.2.91-2.6 1.95l-.14.37a.11.11 0 0 0 .1.15h6.55a.18.18 0 0 0 .18-.13 4.35 4.35 0 0 0-4.47-5.06z"/>
                </svg>
                Cloudflare
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 bg-white px-3 py-1.5 text-[11px] font-medium tracking-[0.01em] text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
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

              <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 bg-white px-3 py-1.5 text-[11px] font-medium tracking-[0.01em] text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#141414" d="M5.5 3.2 19.2 11a.9.9 0 0 1-.1 1.6l-6.1 2.2-2.2 6.1a.9.9 0 0 1-1.6.1L4.2 4.3a.9.9 0 0 1 1.3-1.1z"/>
                  <circle cx="17.5" cy="17.5" r="2.5" fill="#141414"/>
                </svg>
                Pntr.Dev
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 bg-white px-3 py-1.5 text-[11px] font-medium tracking-[0.01em] text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#181717" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/>
                </svg>
                GitHub
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 bg-white px-3 py-1.5 text-[11px] font-medium tracking-[0.01em] text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#141414" d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z"/>
                </svg>
                Apple
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 bg-white px-3 py-1.5 text-[11px] font-medium tracking-[0.01em] text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="M6.915 4.03c-1.968 0-3.683 1.28-4.871 3.113C.704 9.208 0 11.883 0 14.449c0 .706.07 1.369.21 1.973a6.624 6.624 0 0 0 .265.86 5.297 5.297 0 0 0 .371.761c.696 1.159 1.818 1.927 3.593 1.927 1.497 0 2.633-.671 3.965-2.444.76-1.012 1.144-1.626 2.663-4.32l.756-1.339.186-.325c.061.1.121.196.183.3l2.152 3.595c.724 1.21 1.665 2.556 2.47 3.314 1.046.987 1.992 1.22 3.06 1.22 1.075 0 1.876-.355 2.455-.843a3.743 3.743 0 0 0 .81-.973c.542-.939.861-2.127.861-3.745 0-2.72-.681-5.357-2.084-7.45-1.282-1.912-2.957-2.93-4.716-2.93-1.047 0-2.088.467-3.053 1.308-.652.57-1.257 1.29-1.82 2.05-.69-.875-1.335-1.547-1.958-2.056-1.182-.966-2.315-1.303-3.454-1.303zm10.16 2.053c1.147 0 2.188.758 2.992 1.999 1.132 1.748 1.647 4.195 1.647 6.4 0 1.548-.368 2.9-1.839 2.9-.58 0-1.027-.23-1.664-1.004-.496-.601-1.343-1.878-2.832-4.358l-.617-1.028a44.908 44.908 0 0 0-1.255-1.98c.07-.109.141-.224.211-.327 1.12-1.667 2.118-2.602 3.358-2.602zm-10.201.553c1.265 0 2.058.791 2.675 1.446.307.327.737.871 1.234 1.579l-1.02 1.566c-.757 1.163-1.882 3.017-2.837 4.338-1.191 1.649-1.81 1.817-2.486 1.817-.524 0-1.038-.237-1.383-.794-.263-.426-.464-1.13-.464-2.046 0-2.221.63-4.535 1.66-6.088.454-.687.964-1.226 1.533-1.533a2.264 2.264 0 0 1 1.088-.285z"
                    fill="#0081FB"
                  />
                </svg>
                Meta
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 bg-white px-3 py-1.5 text-[11px] font-medium tracking-[0.01em] text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#F26207" d="M2 1.5A1.5 1.5 0 0 1 3.5 0h7A1.5 1.5 0 0 1 12 1.5V8H3.5A1.5 1.5 0 0 1 2 6.5v-5ZM12 8h8.5A1.5 1.5 0 0 1 22 9.5v5a1.5 1.5 0 0 1-1.5 1.5H12V8ZM2 17.5A1.5 1.5 0 0 1 3.5 16H12v6.5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 2 22.5v-5Z"/>
                </svg>
                Replit
              </span>
            </div>

            {fallbackMode && (
              <div className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-amber-200/80 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800">
                <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
                Local mode
              </div>
            )}
          </header>

          {/* Not Found Banner */}
          {notFoundSlug && (
            <div
              role="alert"
              className="mb-5 flex items-center justify-between gap-3 rounded-2xl border border-amber-200/80 bg-amber-50 px-4 py-3 text-sm text-amber-900"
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

          {/* Elevated Shortener Card */}
          <section className="rounded-[28px] border border-zinc-200/70 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.025),0_14px_38px_rgba(0,0,0,0.045)] sm:p-6">
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div className="relative flex items-center">
                <Link2 className="pointer-events-none absolute left-4 h-4 w-4 text-zinc-400" />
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
                  className="w-full rounded-2xl border border-transparent bg-[#f4f4f6] py-3.5 pl-11 pr-4 text-base text-zinc-950 placeholder-zinc-400 outline-none transition focus:border-zinc-300 focus:bg-white focus:ring-4 focus:ring-zinc-900/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
                />
              </div>

              <div className="flex items-stretch overflow-hidden rounded-2xl border border-transparent bg-[#f4f4f6] transition focus-within:border-zinc-300 focus-within:bg-white focus-within:ring-4 focus-within:ring-zinc-900/[0.04]">
                <span className="flex shrink-0 items-center border-r border-zinc-200/80 bg-zinc-200/45 px-3.5 font-mono text-[13px] text-zinc-600">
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
                  className="min-w-0 flex-1 bg-transparent px-3.5 py-3.5 font-mono text-base text-zinc-950 placeholder-zinc-400 outline-none disabled:cursor-not-allowed disabled:opacity-50"
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-center gap-2.5 rounded-2xl border border-red-200/80 bg-red-50 px-4 py-3 text-sm text-red-700"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-500" />
                  <span>{error}</span>
                </div>
              )}

              {isLimitReached && (
                <p className="pt-0.5 text-center text-xs font-medium tracking-[0.01em] text-zinc-500">
                  {LIMIT_MESSAGE}
                </p>
              )}

              <button
                type="submit"
                disabled={isSubmitting || isLimitReached}
                className="mt-1 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#141414] px-5 py-3.5 text-[14px] font-semibold tracking-[0.01em] text-white shadow-[0_8px_20px_rgba(0,0,0,0.12)] transition hover:bg-zinc-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-zinc-200 disabled:text-zinc-500 disabled:shadow-none"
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

          {/* Airy My Links Section */}
          <section className="mt-10">
            <div className="mb-4 px-1.5">
              <h2 className="text-[13px] font-semibold tracking-[0.01em] text-zinc-800">
                My Links ({links.length}/{MAX_LINKS})
              </h2>
            </div>

            {links.length === 0 ? (
              <div className="rounded-[24px] border border-dashed border-zinc-200/90 bg-white/60 px-6 py-9 text-center">
                <QrCode className="mx-auto mb-2.5 h-6 w-6 text-zinc-300" />
                <p className="text-[13px] font-medium text-zinc-400">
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
                      className="rounded-[24px] border border-zinc-200/70 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.02),0_10px_28px_rgba(0,0,0,0.035)] transition hover:border-zinc-300/80"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <a
                          href={getShortUrl(link.slug)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="truncate font-mono text-[15px] font-semibold tracking-[-0.01em] text-zinc-950 transition hover:text-zinc-600"
                        >
                          {getDisplayShortUrl(link.slug)}
                        </a>
                        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-zinc-200/80 bg-[#f4f4f6] px-2.5 py-1 text-xs font-medium text-zinc-700">
                          <MousePointerClick className="h-3 w-3 text-zinc-500" />
                          {link.clicks}
                        </span>
                      </div>

                      <p
                        className="mt-1.5 truncate text-[12px] leading-relaxed text-zinc-500"
                        title={link.original_url}
                      >
                        {link.original_url}
                      </p>

                      <div className="mt-4 flex items-center gap-2 border-t border-zinc-100 pt-3.5">
                        <button
                          type="button"
                          onClick={() => void handleCopy(link)}
                          className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium transition sm:flex-none ${
                            isCopied
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-zinc-200/80 bg-[#f4f4f6] text-zinc-800 hover:bg-zinc-200/60'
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
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-zinc-200/80 bg-[#f4f4f6] px-3.5 py-2.5 text-xs font-medium text-zinc-800 transition hover:bg-zinc-200/60 sm:flex-none"
                        >
                          <QrCode className="h-3.5 w-3.5" />
                          QR
                        </button>

                        <a
                          href={link.localOnly ? link.original_url : getShortUrl(link.slug)}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="Open link"
                          className="inline-flex items-center justify-center rounded-xl border border-zinc-200/80 bg-[#f4f4f6] p-2.5 text-zinc-700 transition hover:bg-zinc-200/60"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>

                        <button
                          type="button"
                          onClick={() => void handleDelete(link)}
                          disabled={isDeleting}
                          aria-label={`Delete ${link.slug}`}
                          className="ml-auto inline-flex items-center justify-center rounded-xl border border-zinc-200/80 bg-white p-2.5 text-zinc-400 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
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

      {/* Refined QR Code Modal */}
      {qrLink && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-5 backdrop-blur-md"
          onClick={() => setQrLink(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="qr-modal-title"
        >
          <div
            className="w-full max-w-[320px] rounded-[28px] border border-zinc-200/80 bg-white p-6 shadow-[0_24px_60px_rgba(0,0,0,0.16)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-5 flex items-center justify-between gap-3">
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
                className="rounded-xl p-1.5 text-zinc-400 transition hover:bg-[#f4f4f6] hover:text-zinc-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div
              ref={qrWrapperRef}
              className="mx-auto flex items-center justify-center rounded-2xl border border-zinc-100 bg-white p-5 shadow-[inset_0_0_0_1px_rgba(0,0,0,0.02)]"
            >
              <QRCodeCanvas
                value={qrLink.localOnly ? qrLink.original_url : getShortUrl(qrLink.slug)}
                size={212}
                level="H"
                includeMargin={false}
                bgColor="#ffffff"
                fgColor="#141414"
              />
            </div>

            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                onClick={handleDownloadQr}
                className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-[#141414] px-4 py-3 text-sm font-semibold text-white shadow-[0_6px_16px_rgba(0,0,0,0.12)] transition hover:bg-zinc-800"
              >
                <Download className="h-4 w-4" />
                Download PNG
              </button>
              <button
                type="button"
                onClick={() => void handleCopy(qrLink)}
                className="flex items-center justify-center rounded-2xl border border-zinc-200/80 bg-[#f4f4f6] px-3.5 py-3 text-zinc-800 transition hover:bg-zinc-200/60"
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

      {/* Subtle Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-7 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#141414] px-5 py-2.5 text-xs font-medium tracking-[0.01em] text-white shadow-[0_8px_24px_rgba(0,0,0,0.18)]"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
