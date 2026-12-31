/** As the sheet comes up: see Sheet.module.css. */
export const SLIDE = { duration: 200, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }

export const matches = (query: string) => Boolean(window.matchMedia?.(query).matches)

/** Not for someone who asked for less motion, and not where nothing can move. */
export const canSlide = (element: HTMLElement) =>
  typeof element.animate === 'function' && !matches('(prefers-reduced-motion: reduce)')

export const at = (x: number) => `translateX(${x}px)`

/** Moves the element from where it is to `x`, and leaves it there. */
export function slide(element: HTMLElement, x: number, then: () => void) {
  const from = element.style.transform || at(0)
  element.style.willChange = 'transform'
  // The style already says where it ends, so nothing is painted in between when the movement is over.
  element.style.transform = at(x)
  element.animate([{ transform: from }, { transform: at(x) }], SLIDE).onfinish = then
}

/** At rest nothing is left on the element, so what is fixed or sticky in it stands as before. */
export function rest(element: HTMLElement) {
  element.style.transform = ''
  element.style.willChange = ''
}
