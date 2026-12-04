'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useRouter } from 'next/navigation';

type Destination = { href?: string; onSelect?: () => void };

interface FridayDraggableSelectionProps {
  activeIndex: number;
  destinations: readonly Destination[];
  className?: string;
  wholeDock?: boolean;
}

/** Pointer-following Friday lens: no navigation until release, then snap to one target. */
export function FridayDraggableSelection({ activeIndex, destinations, className = '', wholeDock = false }: FridayDraggableSelectionProps) {
  const router = useRouter();
  const count = destinations.length;
  const selected = Math.max(0, Math.min(count - 1, activeIndex));
  const [position, setPosition] = useState(selected);
  const [dragging, setDragging] = useState(false);
  const current = useRef(selected);
  const gesture = useRef<{ pointerId: number; startX: number; startPosition: number; moved: boolean } | null>(null);

  useEffect(() => {
    if (gesture.current) return;
    current.current = selected;
    setPosition(selected);
  }, [selected]);

  const show = (next: number) => {
    const clamped = Math.max(0, Math.min(count - 1, next));
    current.current = clamped;
    setPosition(clamped);
  };

  const start = (event: PointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0 || !event.isPrimary || !count) return;
    gesture.current = { pointerId: event.pointerId, startX: event.clientX, startPosition: current.current, moved: false };
    if (!wholeDock) setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const move = (event: PointerEvent<HTMLSpanElement>) => {
    const state = gesture.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const bar = event.currentTarget.parentElement;
    const width = bar?.getBoundingClientRect().width ?? 0;
    if (!width) return;
    const delta = event.clientX - state.startX;
    if (Math.abs(delta) > 7) state.moved = true;
    if (state.moved) {
      if (wholeDock) setDragging(true);
      show(wholeDock ? (event.clientX - bar!.getBoundingClientRect().left) / width * count - 0.5 : state.startPosition + delta / width * count);
    }
  };

  const finish = (event: PointerEvent<HTMLSpanElement>, cancelled: boolean) => {
    const state = gesture.current;
    if (!state || state.pointerId !== event.pointerId) return;
    gesture.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const rect = event.currentTarget.parentElement?.getBoundingClientRect();
    const targetIndex = cancelled ? selected : wholeDock && rect?.width ? Math.max(0, Math.min(count - 1, Math.floor((event.clientX - rect.left) / rect.width * count))) : !state.moved ? selected : Math.round(current.current);
    show(targetIndex);
    if (cancelled) return;
    // A tap on the lens must preserve the active button action (notably close drawer).
    if (!wholeDock && !state.moved && !destinations[targetIndex]?.onSelect) return;
    if (wholeDock && targetIndex === selected && !destinations[targetIndex]?.href) return;
    const target = destinations[targetIndex];
    if (target?.onSelect) target.onSelect();
    else if (target?.href) router.push(target.href);
  };

  if (count !== 4) return null;
  return (
    <span className={`friday-drag-selection ${wholeDock ? 'friday-drag-selection--whole' : ''} ${className}`.trim()} aria-hidden="true">
      <span
        className="friday-drag-selection__lens"
        data-dragging={dragging ? 'true' : 'false'}
        style={{ left: `${(position + 0.5) / count * 100}%` }}
      />
      <span
        className="friday-drag-selection__handle"
        data-dragging={dragging ? 'true' : 'false'}
        style={{ left: `${(position + 0.5) / count * 100}%` }}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={(event) => finish(event, false)}
        onPointerCancel={(event) => finish(event, true)}
        onLostPointerCapture={(event) => finish(event, true)}
      />
    </span>
  );
}
