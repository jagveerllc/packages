import { DestroyRef, type Signal, inject, signal } from '@angular/core';

const query = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

/**
 * Whether the person asked for less motion, kept up to date. The design package stops CSS animations for them by itself;
 * this is for what a script moves.
 */
export function reducedMotion(): Signal<boolean> {
  const media = query();
  const reduced = signal(media?.matches ?? false);
  const changed = () => reduced.set(media!.matches);
  media?.addEventListener('change', changed);
  inject(DestroyRef).onDestroy(() => media?.removeEventListener('change', changed));
  return reduced.asReadonly();
}

/** How to scroll something into view: smoothly, or at once for someone who asked for less motion. */
export function scrollBehavior(): ScrollBehavior {
  return query()?.matches ? 'auto' : 'smooth';
}
