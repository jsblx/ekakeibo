/**
 * Lets what React takes away go out with an animation. Call it while the element is taken out of
 * the document (the cleanup of a layout effect or of a `ref`). The element itself is put back where it
 * stood, before anything is painted, with `className` on it, which has to give it an animation that
 * ends where it is not seen (`forwards`). When that is over, it is removed for good.
 *
 * Where nothing can be animated (jsdom), nothing is put back. With reduced motion the class gives no
 * animation, and it is removed again at once, unpainted.
 */
export function leave(element: HTMLElement, className: string | undefined) {
  if (typeof element.getAnimations !== 'function') return
  const parent = element.parentNode
  const next = element.nextSibling
  // Taking it out of the document loses how far it was scrolled.
  const scrolled = [element, ...element.children].map((part) => [part, part.scrollTop] as const)
  queueMicrotask(() => {
    // Still there: the effect only ran again.
    if (element.isConnected) return
    // A window goes to the end of the document, where nothing of the page lies over it or its shade.
    const home = parent?.isConnected && !(element instanceof HTMLDialogElement) ? parent : document.body
    home.insertBefore(element, next?.parentNode === home ? next : null)
    if (className) element.classList.add(className)
    // Only to be seen: it takes no tap, no focus, and no screen reader finds it.
    element.inert = true
    element.setAttribute('aria-hidden', 'true')
    // Not a modal window any more: the class has to place it as one.
    if (element instanceof HTMLDialogElement) element.setAttribute('open', '')
    for (const [part, top] of scrolled) part.scrollTop = top
    const running = element.getAnimations()
    const done = () => element.remove()
    if (running.length === 0) done()
    else void Promise.allSettled(running.map((animation) => animation.finished)).then(done)
  })
}

/** For `ref`: what it is on fades out, or whatever `className` says, when it is taken away. */
export function leaves(className: string | undefined) {
  return (element: HTMLElement | null) => () => {
    if (element) leave(element, className)
  }
}
