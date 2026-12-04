'use client';

import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { useFridayGlass } from './FridayGlassProvider';
import type { V6Controller, V6Phase } from '@/lib/friday-glass/navigation-v6';

type Destination = { href?: string; onSelect?: () => void };
type Gesture = { id: number; x: number; y: number; bounds: DOMRect; moved: boolean };

// Encode the normal of a capsule into R/G, with a neutral center and a curved rim.
// One small texture per optical lens, shared by every animation frame.
function createCapsuleMap(): string | undefined {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 48;
  const context = canvas.getContext('2d');
  if (!context) return;
  const map = context.createImageData(canvas.width, canvas.height);
  const radius = 22;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const horizontal = x + .5 - canvas.width / 2;
      const vertical = y + .5 - canvas.height / 2;
      const normalX = horizontal - Math.max(-24, Math.min(24, horizontal));
      const distance = Math.hypot(normalX, vertical);
      const depth = radius - distance;
      const bend = depth < 0 || depth > 12 ? 0 : Math.sin(Math.PI * depth / 12);
      const offset = (y * canvas.width + x) * 4;
      map.data[offset] = 127.5 + 127.5 * bend * normalX / (distance || 1);
      map.data[offset + 1] = 127.5 + 127.5 * bend * vertical / (distance || 1);
      map.data[offset + 3] = 255;
    }
  }
  context.putImageData(map, 0, 0);
  return canvas.toDataURL();
}

const clamp = (position: number) => Math.max(0, Math.min(3, position));

export function FridayNavigationLens({
  activeIndex, destinations, mobile = false,
}: { activeIndex: number; destinations: readonly Destination[]; mobile?: boolean }) {
  const router = useRouter();
  const { backend, reducedMotion, preferences } = useFridayGlass();
  const optics = backend === 'optical' && preferences.intensity > 0 && !reducedMotion;
  const root = useRef<HTMLSpanElement>(null);
  const current = useRef({ activeIndex, destinations });
  const id = 'friday-nav-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [map, setMap] = useState<string>();
  const surface = useRef<HTMLSpanElement>(null);
  const v6 = useRef<V6Controller | null>(null);
  const phaseRef = useRef<V6Phase>('rest');
  const setLensPhase = (next: V6Phase) => {
    phaseRef.current = next;
    setPhase(next);
    v6.current?.update(position.current, next, Math.round(position.current));
  };
  const position = useRef(activeIndex);
  const setPosition = useRef((next: number) => {
    position.current = next;
    if (surface.current) surface.current.style.translate = `calc(${next * 100}% + ${next * 4}px) 0`;
    if (root.current) root.current.dataset.target = String(Math.round(next));
    v6.current?.update(next, phaseRef.current, Math.round(next));
  }).current;
  const [phase, setPhase] = useState<'rest' | 'lift' | 'drag' | 'snap'>('rest');

  useEffect(() => {
    current.current = { activeIndex, destinations };
  }, [activeIndex, destinations]);

  useEffect(() => {
    setPosition(activeIndex);
  }, [activeIndex, setPosition]);

  useEffect(() => {
    if (optics && !map) setMap(createCapsuleMap());
  }, [map, optics]);

  useEffect(() => {
    if (mobile || reducedMotion || backend === 'safe' || preferences.intensity <= 0 || !root.current) return;
    let cancelled = false;
    // Keep the GPU shader and image pipeline entirely out of the iPhone bundle.
    void import('@/lib/friday-glass/navigation-v6').then(({ mountFridayV6 }) => {
      if (cancelled || !root.current) return;
      const controller = mountFridayV6(root.current, preferences.intensity);
      v6.current = controller;
      controller?.update(position.current, phaseRef.current, Math.round(position.current));
    }).catch(() => undefined);
    return () => { cancelled = true; v6.current?.destroy(); v6.current = null; };
  }, [mobile, reducedMotion, backend, preferences.intensity]);

  useEffect(() => {
    const bar = root.current?.parentElement;
    if (!bar) return;
    let gesture: Gesture | undefined;
    let timer: number | undefined;
    let frame = 0;
    let suppressClick = false;
    const targetIndex = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return -1;
      const action = target.closest('a, button');
      if (action?.parentElement !== bar) return -1;
      return Array.from(bar.children).filter(child => child.matches('a, button')).indexOf(action);
    };
    const recover = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setLensPhase('rest'), 280);
    };
    const down = (event: PointerEvent) => {
      const next = targetIndex(event.target);
      if (!event.isPrimary || event.button !== 0 || next < 0 ||
          event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      suppressClick = false;
      window.clearTimeout(timer);
      gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, bounds: bar.getBoundingClientRect(), moved: false };
      setPosition(next);
      setLensPhase('lift');
    };
    const move = (event: PointerEvent) => {
      if (!gesture || gesture.id !== event.pointerId) return;
      const delta = Math.abs(event.clientX - gesture.x);
      if (!gesture.moved) {
        if (Math.abs(event.clientY - gesture.y) > Math.max(7, delta)) {
          gesture = undefined;
          setPosition(current.current.activeIndex);
          setLensPhase('rest');
          return;
        }
        if (delta < 7) return;
        gesture.moved = true;
        bar.setPointerCapture(event.pointerId);
        setLensPhase('drag');
      }
      const { left, width } = gesture.bounds;
      const next = clamp((event.clientX - left) / width * 4 - .5);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setPosition(next));
    };
    const finish = (event: PointerEvent) => {
      if (!gesture || gesture.id !== event.pointerId) return;
      // Touch can transfer implicit capture from the link to the dock.
      if (event.type === 'lostpointercapture' && event.target !== bar) return;
      const { moved, bounds } = gesture;
      gesture = undefined;
      cancelAnimationFrame(frame);
      const cancelled = event.type !== 'pointerup';
      const active = current.current.activeIndex;
      const next = cancelled || !moved ? active : clamp(Math.floor((event.clientX - bounds.left) / bounds.width * 4));
      if (moved || cancelled) setPosition(next);
      setLensPhase(cancelled ? 'rest' : 'snap');
      recover();
      if (moved && !cancelled) {
        suppressClick = true;
        const destination = current.current.destinations[next];
        if (destination?.onSelect) destination.onSelect();
        else if (destination?.href && next !== active) router.push(destination.href);
      }
    };
    const click = (event: MouseEvent) => {
      if (suppressClick && event.detail !== 0) {
        suppressClick = false;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const next = targetIndex(event.target);
      if (next < 0 || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      if (link?.href === window.location.href) event.preventDefault();
      setPosition(next);
      setLensPhase('snap');
      recover();
    };
    const leave = (event: PointerEvent) => {
      if (gesture?.moved) return;
      finish(event);
    };

    bar.addEventListener('pointerdown', down);
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', finish);
    bar.addEventListener('pointercancel', finish);
    bar.addEventListener('lostpointercapture', finish);
    bar.addEventListener('pointerleave', leave);
    bar.addEventListener('click', click, true);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      bar.removeEventListener('pointerdown', down);
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', finish);
      bar.removeEventListener('pointercancel', finish);
      bar.removeEventListener('lostpointercapture', finish);
      bar.removeEventListener('pointerleave', leave);
      bar.removeEventListener('click', click, true);
    };
  }, [router, setPosition]);

  return (
    <span ref={root} className="friday-drag-selection friday-navigation-lens" aria-hidden="true"
      data-phase={phase} data-target={Math.round(position.current)} data-reduced-motion={reducedMotion}>
      <span className="friday-navigation-lens__backdrop" />
      <span ref={surface} className="friday-drag-selection__lens friday-navigation-lens__surface"
        style={{ left: '12.5%', translate: `calc(${position.current * 100}% + ${position.current * 4}px) 0`, '--friday-lens-filter': optics && map ? `url(#${id})` : undefined } as CSSProperties} />
      {optics && map && (
        <svg width="0" height="0" className="friday-navigation-lens__filter" focusable="false">
          <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feImage href={map} width="100%" height="100%" preserveAspectRatio="none" result="capsule" />
            <feDisplacementMap in="SourceGraphic" in2="capsule" scale={(mobile ? 8 : 5) * preferences.intensity / 65}
              xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </svg>
      )}
    </span>
  );
}
