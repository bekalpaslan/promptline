import { useLayoutEffect, useRef, type RefObject } from "react"

// The sidebar's rows sliding apart for a dragged prompt (BEHAVIOR.md, the
// drag). Each time the slot moves, every row that changed place starts from
// where it was seen and slides to where it now is (FLIP), so the tree's
// layout is always the final one and only a transform is ever in flight.

const SLIDE_MS = 160
const EASE = "cubic-bezier(0.2, 0, 0, 1)"

/** The tree's rows and headers, and the slot, top to bottom */
export const slideRows = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>('[role="treeitem"], [data-drop-slot]')]

/** Slides the rows each time `slotKey` changes; "" when nothing is lifted */
export function useRowSlide(list: RefObject<HTMLElement | null>, slotKey: string) {
  const tops = useRef(new Map<HTMLElement, number>())
  const running = useRef(new Map<HTMLElement, Animation>())
  useLayoutEffect(() => {
    if (!list.current) return
    const before = tops.current
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const now = new Map<HTMLElement, number>()
    const starts: [HTMLElement, number][] = []
    // Read everything, then write: one layout for the whole tree. offsetTop
    // is the layout's, blind to a slide in flight, so that is added back
    for (const el of slideRows(list.current)) {
      const top = el.offsetTop
      now.set(el, top)
      const was = before.get(el)
      if (was === undefined || was === top || still || el.hasAttribute("data-drop-slot")) continue
      const inFlight = running.current.has(el) ? new DOMMatrixReadOnly(getComputedStyle(el).transform).m42 : 0
      starts.push([el, was + inFlight - top])
    }
    for (const [el, from] of starts) {
      running.current.get(el)?.cancel()
      const slide = el.animate([{ transform: `translateY(${from}px)` }, { transform: "none" }], { duration: SLIDE_MS, easing: EASE })
      running.current.set(el, slide)
      slide.onfinish = () => {
        if (running.current.get(el) === slide) running.current.delete(el)
      }
    }
    // Nothing lifted: the next lift measures afresh
    tops.current = slotKey ? now : new Map<HTMLElement, number>()
  }, [list, slotKey])
}
