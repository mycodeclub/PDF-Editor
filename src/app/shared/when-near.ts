import { DestroyRef, ElementRef, inject, signal, type Signal } from '@angular/core';

/** True once the element has come close to the screen. Long PDFs prepare only the pages people actually reach. */
export function whenNear(margin = 1200): Signal<boolean> {
  const near = signal(false),
    watch = new IntersectionObserver(
      (e) => {
        if (!e.some((x) => x.isIntersecting)) return;
        near.set(true);
        watch.disconnect();
      },
      { rootMargin: `${margin}px` },
    );
  watch.observe(inject<ElementRef<HTMLElement>>(ElementRef).nativeElement);
  inject(DestroyRef).onDestroy(() => watch.disconnect());
  return near.asReadonly();
}
