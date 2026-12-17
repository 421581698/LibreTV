'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MobileTabBar } from '@/components/home/header/MobileTabBar';
import { FridayNavigationLens } from '@/components/friday/FridayNavigationLens';
import { LiquidGlassSurface } from '@/components/ui/liquid-glass';
import { attachEnvironmentEngine } from '@/lib/ipad-edition/environment-engine';
import { resolveIpadNavigationLayout } from '@/lib/ipad-edition/container';
import { detectLightweightRenderCapabilities, selectRenderPolicy } from '@/lib/ipad-edition/render-engine';
import dynamic from 'next/dynamic';
const IpadLayoutDiagnostics = dynamic(() => import('@/components/ipad-edition/IpadLayoutDiagnostics').then(m=>m.IpadLayoutDiagnostics),{ssr:false});

const primaryNavigation = [
  { label: '首页', href: '/ipad-edition', icon: 'house' },
  { label: '电影', href: '/ipad-edition/movies', icon: 'clapperboard' },
  { label: '电视剧', href: '/ipad-edition/series', icon: 'tv' },
  { label: '动漫', href: '/ipad-edition/anime', icon: 'drama' },
] as const;

const personalNavigation = [
  { label: '搜索', href: '/ipad-edition/search', icon: 'search' },
  { label: '我的', href: '/ipad-edition/library', icon: 'user-round' },
  { label: '设置', href: '/ipad-edition/settings', icon: 'settings' },
] as const;

type NavigationIconName = 'house' | 'user-round' | 'search' | 'panel-left' | 'x' | 'settings' | 'clapperboard' | 'tv' | 'drama';

function NavigationIcon({ name }: { name: NavigationIconName }) {
  const common = {
    viewBox: '0 0 24 24',
    className: 'ipad-nav__icon',
    'aria-hidden': true as const,
    focusable: false as const,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  if (name === 'house') {
    return <svg {...common}><path d="m3.5 10 8.5-6.8 8.5 6.8v9.2a1 1 0 0 1-1 1h-5.2v-6.1H9.2v6.1H4.5a1 1 0 0 1-1-1z" /></svg>;
  }
  if (name === 'user-round') {
    return <svg {...common}><circle cx="12" cy="8" r="3.4" /><path d="M4.7 20c.6-3.5 3.1-5.3 7.3-5.3s6.7 1.8 7.3 5.3" /></svg>;
  }
  if (name === 'settings') {
    return <svg {...common}><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.1 1.9-1.7 2.9-2.2-.5a7.8 7.8 0 0 1-1.7 1l-.7 2.1h-3.4l-.7-2.1a7.8 7.8 0 0 1-1.7-1l-2.2.5-1.7-2.9 1.1-1.9a7.5 7.5 0 0 1 0-2l-1.1-1.9 1.7-2.9 2.2.5a7.8 7.8 0 0 1 1.7-1l.7-2.1h3.4l.7 2.1a7.8 7.8 0 0 1 1.7 1l2.2-.5 1.7 2.9-1.1 1.9a7.5 7.5 0 0 1 0 2Z" transform="translate(-1 -1) scale(1.08)" /></svg>;
  }
  if (name === 'search') {
    return <svg {...common}><circle cx="10.7" cy="10.7" r="6.4" /><path d="m15.4 15.4 4.6 4.6" /></svg>;
  }
  if (name === 'panel-left') {
    return <svg {...common}><rect x="3.5" y="4" width="17" height="16" rx="2.2" /><path d="M9 4v16" /></svg>;
  }
  if (name === 'x') {
    return <svg {...common}><path d="m18 6-12 12M6 6l12 12" /></svg>;
  }
  if (name === 'clapperboard') {
    return <svg {...common}><path d="M4 8h16v12H4zM4 8l2-4h14l-2 4M9 4l3 4m3-4 3 4" /></svg>;
  }
  if (name === 'tv') {
    return <svg {...common}><rect x="3" y="6" width="18" height="13" rx="2" /><path d="m8 3 4 3 4-3M9 22h6" /></svg>;
  }
  if (name === 'drama') {
    return <svg {...common}><path d="M4 5.5 12 3l8 2.5v10L12 18l-8-2.5z" /><path d="M4 5.5 12 8l8-2.5M12 8v10M8 10l-2 2m10-2 2 2" /></svg>;
  }
  return <svg {...common}><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.1 1.9-1.7 2.9-2.2-.5a7.8 7.8 0 0 1-1.7 1l-.7 2.1h-3.4l-.7-2.1a7.8 7.8 0 0 1-1.7-1l-2.2.5-1.7-2.9 1.1-1.9a7.5 7.5 0 0 1 0-2l-1.1-1.9 1.7-2.9 2.2.5a7.8 7.8 0 0 1 1.7-1l.7-2.1h3.4l.7 2.1a7.8 7.8 0 0 1 1.7 1l2.2-.5 1.7 2.9-1.1 1.9a7.5 7.5 0 0 1 0 2Z" transform="translate(-1 -1) scale(1.08)" /></svg>;
}

export function IpadEditionShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || '/ipad-edition';
  const [diagnosticsEnabled,setDiagnosticsEnabled]=useState(false);
  useEffect(()=>{setDiagnosticsEnabled(new URLSearchParams(window.location.search).get('__layout_debug')==='1');},[pathname]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [cinemaScrolled, setCinemaScrolled] = useState(false);
  const [wideLayout, setWideLayout] = useState(false);
  const [mobileWebsite, setMobileWebsite] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const environmentRootRef = useRef<HTMLDivElement | null>(null);
  const wideLayoutRef = useRef(false);

  useEffect(() => {
    // Limit this worker to the iPad Edition. It caches only a generic offline
    // navigation fallback, never video/API/auth responses or the app shell.
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator) ||
        !window.isSecureContext) return;
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    void navigator.serviceWorker.register('/ipad-edition-sw.js', { scope: '/ipad-edition' })
      .then((registration) => {
        if (cancelled) return;
        const onVisible = () => {
          if (document.visibilityState === 'visible') void registration.update().catch(() => undefined);
        };
        document.addEventListener('visibilitychange', onVisible);
        cleanup = () => document.removeEventListener('visibilitychange', onVisible);
      }).catch(() => undefined);
    return () => { cancelled = true; cleanup?.(); };
  }, []);

  useEffect(() => {
    const root = environmentRootRef.current;
    if (!root) return;
    const updateLayout = (width?:number) => {
      // Safari desktop requests normally advertise Macintosh rather than iPhone.
      // Do not use viewport width alone: desktop mode on a phone stays desktop.
      setMobileWebsite(/iPhone|iPod|Android.*Mobile/i.test(navigator.userAgent));
      const expanded = resolveIpadNavigationLayout(width??root.getBoundingClientRect().width) === 'expanded';
      // Content and artwork can change the observed height after the drawer opens.
      // Only crossing the width breakpoint should reset navigation state.
      if (wideLayoutRef.current === expanded) return;
      wideLayoutRef.current = expanded;
      setWideLayout(expanded);
      setSidebarOpen(false);
    };
    updateLayout();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(entries=>{const entry=entries[0];if(entry)updateLayout(entry.borderBoxSize?.[0]?.inlineSize??entry.contentRect.width);}) : null;
    observer?.observe(root);
    const onResize=()=>updateLayout();
    if(!observer)window.addEventListener('resize', onResize, { passive: true });
    const detachEnvironment = attachEnvironmentEngine(root);
    const renderPolicy = selectRenderPolicy(detectLightweightRenderCapabilities());
    root.dataset.renderBackend = renderPolicy.backend;
    // The shell no longer probes WebGL. Its CSS policy must not claim the
    // independent Friday glass engine lacks displacement support; doing so
    // globally hides its optical slot even on capable iPads.
    delete root.dataset.renderDisplacement;
    root.dataset.renderMotion = renderPolicy.allowContinuousAnimation ? 'enabled' : 'reduced';
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', onResize);
      detachEnvironment();
      delete root.dataset.renderBackend;
      delete root.dataset.renderDisplacement;
      delete root.dataset.renderMotion;
    };
  }, []);

  useEffect(() => {
    if (pathname !== '/ipad-edition') {
      setCinemaScrolled(false);
      return;
    }
    const updateScrollState = () => setCinemaScrolled(window.scrollY > 200);
    // The initial scrollY read in the hydration effect was a sampled forced
    // layout hotspot. Let the first paint commit, then synchronize position.
    // Scroll events are coalesced to one read per animation frame.
    let frame=0;
    const queue=()=>{ if(frame) return; frame=requestAnimationFrame(()=>{frame=0;updateScrollState();}); };
    const initial=requestAnimationFrame(()=>queue());
    window.addEventListener('scroll', queue, { passive: true });
    return ()=>{cancelAnimationFrame(initial);cancelAnimationFrame(frame);window.removeEventListener('scroll',queue);};
  }, [pathname]);

  useEffect(() => {
    // Route changes must never carry an expanded navigation panel into the next page.
    setSidebarOpen(false);
  }, [pathname]);
  const isPlayerRoute = pathname === '/ipad-edition/watch' || pathname.startsWith('/ipad-edition/watch/');
  const isChromeHidden = isPlayerRoute;

  useEffect(() => {
    if (isChromeHidden || !sidebarOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const sidebar = document.getElementById('ipad-edition-sidebar');
    const focusable = () => Array.from(sidebar?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ) ?? []).filter((element) => element.offsetParent !== null);
    focusable()[0]?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setSidebarOpen(false);
            return;
      }
      if (event.key !== 'Tab') return;
      const elements = focusable();
      if (!elements.length) return;
      const first = elements[0];
      const last = elements[elements.length - 1];
      const current = document.activeElement;
      if (event.shiftKey && (current === first || !sidebar?.contains(current))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (current === last || !sidebar?.contains(current))) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
      menuButtonRef.current?.focus({ preventScroll: true });
    };
  }, [sidebarOpen, isChromeHidden]);

  const isDetailRoute = pathname === '/ipad-edition/detail' || pathname.startsWith('/ipad-edition/detail/');
  const allNavigation = [...primaryNavigation, ...personalNavigation];
  const activeHref = allNavigation.find((item) => item.href !== '/ipad-edition' && pathname.startsWith(item.href))?.href
    ?? (pathname === '/ipad-edition' ? '/ipad-edition' : '');

  const glassDestinations = [
    { onSelect: () => setSidebarOpen((open) => !open) },
    { href: '/ipad-edition' },
    { href: '/ipad-edition/search' },
    { href: '/ipad-edition/library' },
  ];
  const glassIndex = sidebarOpen ? 0 : activeHref === '/ipad-edition/search' ? 2 : activeHref === '/ipad-edition/library' ? 3 : 1;

  return (
    <div
      ref={environmentRootRef}
      className="ipad-edition"
      data-ipad-edition="true"
      data-ipad-player={isPlayerRoute ? 'true' : undefined}
      data-ipad-detail={isDetailRoute ? 'true' : undefined}
      data-ipad-home={pathname === '/ipad-edition' ? 'true' : undefined}
      data-ipad-scrolled={cinemaScrolled ? 'true' : 'false'}
      data-ipad-sidebar-open={sidebarOpen ? 'true' : 'false'}
      data-ipad-layout={wideLayout ? 'expanded' : 'compact'}
    >

      {!isChromeHidden && sidebarOpen && (
        <button
          className="ipad-nav__scrim"
          type="button"
          aria-label="关闭侧边栏"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {!isChromeHidden && (
        <LiquidGlassSurface
          as="aside"
          disableEngine
          variant="panel"
          cornerRadius={24}
          className={`ipad-nav__sidebar${sidebarOpen ? ' is-open' : ''}`}
          id="ipad-edition-sidebar"
          aria-label="主导航"
          aria-hidden={!sidebarOpen}
          inert={!sidebarOpen}
        >
          <Link className="ipad-nav__brand" aria-label="LibreTV 首页" href="/ipad-edition" tabIndex={sidebarOpen ? 0 : -1}>
            <span className="ipad-nav__brand-mark">L</span>
            <span className="ipad-nav__brand-copy">
              <strong>LibreTV</strong>
              <small>YOUR CINEMA</small>
            </span>
          </Link>
          <button
            type="button"
            className="ipad-nav__collapse-button"
            aria-label="收起侧边栏"
            title="收起侧边栏"
            aria-expanded={sidebarOpen}
            onClick={() => setSidebarOpen(false)}
          >
            <svg className="ipad-nav__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg>
          </button>

          <p className="ipad-nav__section-label">主导航</p>
          <nav className="ipad-nav__links" aria-label="主要内容">
            {primaryNavigation.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                prefetch={false}
                aria-label={item.label}
                title={item.label}
                tabIndex={sidebarOpen ? 0 : -1}
                className={activeHref === item.href ? 'is-active' : ''}
                aria-current={activeHref === item.href ? 'page' : undefined}
              >
                <NavigationIcon name={item.icon} />
                <span>{item.label}</span>
                {activeHref === item.href && <i aria-hidden="true" />}
              </Link>
            ))}
          </nav>

          <p className="ipad-nav__section-label ipad-nav__section-label--tools">个人与工具</p>
          <nav className="ipad-nav__links" aria-label="个人与工具">
            {personalNavigation.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                prefetch={false}
                aria-label={item.label}
                title={item.label}
                tabIndex={sidebarOpen ? 0 : -1}
                className={activeHref === item.href ? 'is-active' : ''}
                aria-current={activeHref === item.href ? 'page' : undefined}
              >
                <NavigationIcon name={item.icon} />
                <span>{item.label}</span>
                {activeHref === item.href && <i aria-hidden="true" />}
              </Link>
            ))}
          </nav>

          <div className="ipad-nav__sidebar-foot">
            <span>LIBRETV · IPAD EDITION</span>
          </div>
        </LiquidGlassSurface>
      )}

      <main className="ipad-edition__main">
        {!isChromeHidden && mobileWebsite && <MobileTabBar ipadEdition />}
        {!isChromeHidden && !mobileWebsite && (
          <header className="ipad-nav__topbar">
            <LiquidGlassSurface as="div" disableEngine variant="dock" cornerRadius={999} className="ipad-nav__topbar-inner">
              <FridayNavigationLens activeIndex={glassIndex} destinations={glassDestinations} />
              <button
                ref={menuButtonRef}
                className={`ipad-nav__capsule-action ipad-nav__menu-button${sidebarOpen ? ' is-active' : ''}`}
                type="button"
                aria-label={sidebarOpen ? '收起侧边栏' : '展开侧边栏'}
                aria-expanded={sidebarOpen}
                aria-controls="ipad-edition-sidebar"
                onClick={() => setSidebarOpen((open) => !open)}
              >
                <NavigationIcon name="panel-left" />
              </button>

              <Link
                draggable={false}
                className={`ipad-nav__capsule-action${activeHref === '/ipad-edition' ? ' is-active' : ''}`}
                href="/ipad-edition"
                aria-label="首页"
                aria-current={activeHref === '/ipad-edition' ? 'page' : undefined}
              >
                <NavigationIcon name="house" />
              </Link>
              <Link
                draggable={false}
                className={`ipad-nav__capsule-action${activeHref === '/ipad-edition/search' ? ' is-active' : ''}`}
                href="/ipad-edition/search"
                aria-label="搜索"
                aria-current={activeHref === '/ipad-edition/search' ? 'page' : undefined}
              >
                <NavigationIcon name="search" />
              </Link>
              <Link
                draggable={false}
                className={`ipad-nav__capsule-action${activeHref === '/ipad-edition/library' ? ' is-active' : ''}`}
                href="/ipad-edition/library"
                aria-label="我的"
                aria-current={activeHref === '/ipad-edition/library' ? 'page' : undefined}
              >
                <NavigationIcon name="user-round" />
              </Link>
            </LiquidGlassSurface>
          </header>
        )}
        {children}
      </main>
      {!isChromeHidden && diagnosticsEnabled && <IpadLayoutDiagnostics />}
    </div>
  );
}
