import { useEffect, useLayoutEffect, useRef, type PointerEvent, type RefObject } from "react"

// The scrollbar of the two prompt lists (the sidebar's tree and the
// popup's), drawn over the rows instead of beside them. A native bar takes
// its 8 px out of the rows, so a highlight that runs the window's whole
// width stopped short of it, at a strip that was empty until the pointer
// came (the user, 2026-12-30). This one stands in the rows' own 8 px right
// inset: the fill passes under it and nothing moves when it comes. It shows
// whenever there is something to scroll, and only the thumb takes the
// pointer, so a click beside it is still the row's.

/** For the list itself: the native bar off, and the thumb's layer kept to
 *  the list, under what stands over its edge (the sidebar's resize handle) */
export const LIST_SCROLL = "isolate overflow-y-auto [scrollbar-width:none]"

const MIN_THUMB = 24

/** The first child of the scrolling list `list` */
export function ListScrollbar({ list }: { list: RefObject<HTMLElement | null> }) {
  const thumb = useRef<HTMLDivElement>(null)
  // Where the drag took hold: the pointer's and the list's position then
  const grip = useRef<{ y: number; top: number } | null>(null)

  const place = () => {
    const el = list.current
    const t = thumb.current
    if (!el || !t) return
    const range = el.scrollHeight - el.clientHeight
    t.style.display = range > 1 ? "" : "none"
    if (range <= 1) return
    const h = Math.max(MIN_THUMB, (el.clientHeight / el.scrollHeight) * el.clientHeight)
    t.style.height = `${h}px`
    t.style.transform = `translateY(${(el.scrollTop / range) * (el.clientHeight - h)}px)`
  }
  // After every render of the list: a fold or an edit changes how much
  // there is to scroll without resizing the list
  useLayoutEffect(place)
  // Not a layout effect: on the first mount those run before the parent's
  // ref is set, so the list was never watched
  useEffect(() => {
    const el = list.current
    if (!el) return
    place()
    const on = () => place()
    const ro = new ResizeObserver(on)
    ro.observe(el)
    el.addEventListener("scroll", on, { passive: true })
    return () => {
      ro.disconnect()
      el.removeEventListener("scroll", on)
    }
    // place reads refs alone
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list])

  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const el = list.current
    if (!el || !grip.current) return
    const room = el.clientHeight - e.currentTarget.offsetHeight
    if (room > 0) el.scrollTo({ top: grip.current.top + ((e.clientY - grip.current.y) / room) * (el.scrollHeight - el.clientHeight) })
  }
  return (
    // No height of its own, stuck to the list's top edge
    <div aria-hidden className="pointer-events-none sticky top-0 z-20 h-0">
      <div
        ref={thumb}
        data-scroll-thumb
        className="pointer-events-auto absolute right-0 top-0 w-2 rounded-full border-2 border-transparent bg-(--scroll-thumb) bg-clip-padding hover:bg-(--scroll-thumb-hover) active:bg-(--scroll-thumb-hover)"
        style={{ display: "none" }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !list.current) return
          // The keyboard stays where it was (the popup's search box)
          e.preventDefault()
          e.stopPropagation()
          e.currentTarget.setPointerCapture(e.pointerId)
          grip.current = { y: e.clientY, top: list.current.scrollTop }
        }}
        onPointerMove={drag}
        onLostPointerCapture={() => (grip.current = null)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  )
}
