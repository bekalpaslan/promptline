import { Fragment, isValidElement, useMemo } from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { RiAddLine, RiCloseLine } from "@remixicon/react"
import { C } from "@/lib/core"
import { cn } from "@/lib/utils"
import { Kbd as UiKbd } from "@/components/ui/kbd"

// The small pieces both windows draw for a prompt: key caps, chips (#tags,
// placeholders, badges), match highlights, tokenized prompt text. One
// definition each, so the popup and the manager cannot drift apart; the
// design-system bundle (design/entry.tsx) renders these same components.

// The shared Kbd in the kit's 16px bordered-square idiom. A key, not a
// label: a label is a Chip.
export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <UiKbd className="h-4 min-w-4 shrink-0 rounded-sm border border-border bg-background px-0.5 font-mono text-micro font-normal text-muted-foreground">
      {/* Centred on its capitals and digits, as a small Chip is */}
      <span className="block [text-box:trim-both_cap_alphabetic]">{children}</span>
    </UiKbd>
  )
}

// A key combination, one cap per key, set closer together than a key is to
// its label. "Ctrl+Alt+Space" and "Ctrl ↵" both split.
export function Keys({ combo }: { combo: string }) {
  const keys = combo.split(/\+|\s+/).filter(Boolean)
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 align-middle">
      {keys.map((k, i) => (
        <Kbd key={i}>{k}</Kbd>
      ))}
    </span>
  )
}

// Every small label in the app is a Chip: #tags, {placeholders}, the {N} and
// +N badges, add-suggestions, the sidebar's scope, the import badges. The
// whole look lives in this table — change a chip here, never at a call site.
// `tone` says what the chip is, `size` where it sits: `sm` in a row or card,
// `md` level with an input in the editor, `inline` inside wrapping text.
// Chips are tinted grounds, never outlines: an edge is kept for a state (an
// active filter). `sm` sets 11px text at normal weight on a line exactly its
// size, which is what lets it breathe in 16px.
export const chipVariants = cva(
  "rounded-sm border",
  {
    variants: {
      tone: {
        neutral: "border-transparent bg-secondary text-foreground",
        muted: "border-transparent bg-secondary text-muted-foreground",
        // hue from `--tag`, set by the Chip's `hue`
        tag: "tag-text dark:tag-text-dark",
        builtin: "border-transparent bg-(--param-builtin-bg) text-(--param-builtin)",
        field: "border-transparent bg-(--param-field-bg) text-(--param-field)",
        config: "border-transparent bg-(--param-config-bg) text-(--param-config)",
        bad: "border-transparent bg-destructive/15 text-destructive",
        warn: "border-transparent bg-(--warn)/15 text-(--warn)",
        primary: "border-transparent bg-primary/15 text-foreground",
      },
      size: {
        sm: "flex h-4 shrink-0 items-center gap-0.5 whitespace-nowrap px-1.25 text-micro leading-none font-normal",
        md: "flex h-5 shrink-0 items-center gap-1 whitespace-nowrap px-2 text-xs font-medium",
        // One piece: a line breaks before it, never in it, and a card's
        // three-line clamp drops it whole rather than cutting the label and
        // drawing its "…" outside the ground (the user, 2026-12-30). `clip`,
        // not `hidden`, which would move the baseline to the box's bottom.
        inline: "inline-block max-w-full overflow-clip text-ellipsis whitespace-nowrap px-1 text-xs leading-4 font-medium",
      },
      /** A filter term that is on */
      active: { true: "", false: "" },
      /** Offers to add itself: a + segment, muted until hovered */
      add: { true: "cursor-pointer gap-0 overflow-hidden px-0 text-muted-foreground transition-colors hover:border-primary", false: "" },
    },
    // Resting and active grounds are exclusive: a dark: tint would outrank
    // tag-fill, since variant utilities sort after plain ones
    compoundVariants: [
      { tone: "tag", active: false, className: "tag-tint" },
      { tone: "tag", active: true, className: "tag-fill" },
    ],
    defaultVariants: { tone: "neutral", size: "sm", active: false, add: false },
  }
)

// A small chip's text: centred by its capitals, and cut with an ellipsis when
// the chip is narrower. Clipped sideways only (`clip`; `hidden` clips both
// ways), since the trimmed line's descenders hang out of its box
const CHIP_TEXT = "block min-w-0 [overflow-x:clip] text-ellipsis whitespace-nowrap [text-box:trim-both_cap_alphabetic]"

export type ChipTone = NonNullable<VariantProps<typeof chipVariants>["tone"]>

export function Chip({
  tone,
  size,
  active,
  hue,
  onClick,
  add,
  onRemove,
  removeLabel = "Remove",
  title,
  className,
  children,
  ...aria
}: VariantProps<typeof chipVariants> & {
  /** The tag hue, for tone="tag" */
  hue?: string
  /** Makes the chip a button; without it the chip is text, so it can sit inside one */
  onClick?: (e: React.MouseEvent) => void
  /** An inline × after the label */
  onRemove?: () => void
  removeLabel?: string
  title?: string
  className?: string
  children?: React.ReactNode
  "aria-label"?: string
  "aria-pressed"?: boolean
  "aria-haspopup"?: "menu"
  /** The tag a plain chip stands for, so an enclosing row can act on a click at it */
  "data-tag"?: string
  /** For a row's aria-describedby to point at */
  id?: string
}) {
  const cls = cn(chipVariants({ tone, size, active, add }), onClick && "cursor-pointer focus-ring", className)
  const style = hue ? ({ "--tag": hue } as React.CSSProperties) : undefined
  const body = add ? (
    <>
      <span className="flex items-center self-stretch px-1.5">
        <RiAddLine className="size-3" />
      </span>
      <span className="w-px self-stretch bg-border" />
      <span className="flex items-center pl-1.5 pr-2">{children}</span>
    </>
  ) : (
    <>
      {/* A small chip centres on its capitals and digits, not on the line
          box, which stood a tag's "g" and the {N} braces on its bottom
          edge. An element of the caller's own (a name that truncates) is
          left as the flex item it needs to be */}
      {(size ?? "sm") === "sm" && !isValidElement(children) ? <span className={CHIP_TEXT}>{children}</span> : children}
      {onRemove && (
        <button
          type="button"
          aria-label={removeLabel}
          title={removeLabel}
          className="-mr-1 flex shrink-0 cursor-pointer rounded-sm opacity-70 focus-ring hover:opacity-100 focus-visible:opacity-100"
          onClick={(e) => {
            e.stopPropagation()
            onRemove()
          }}
        >
          <RiCloseLine className="size-3.5" />
        </button>
      )}
    </>
  )
  if (!onClick)
    return (
      <span className={cls} style={style} title={title} {...aria}>
        {body}
      </span>
    )
  return (
    <button type="button" className={cls} style={style} title={title} onClick={onClick} {...aria}>
      {body}
    </button>
  )
}

// One #tag chip, its # drawn. With `onClick` it is a filter button (`active` when the tag
// is a filter term in the query, drawn filled); without, plain text. With
// `rowTarget` it is plain text that carries its tag as `data-tag`, for a
// row that filters on a click at it: a listbox option may hold no button,
// and the popup's rows are options (critique popup, Sam).
export function TagPill({
  tag,
  active,
  onClick,
  onRemove,
  rowTarget,
  size = "sm",
  title,
  children,
}: {
  tag: string
  active?: boolean
  onClick?: (tag: string) => void
  /** The editor's own tags: an inline × takes the tag off the prompt */
  onRemove?: () => void
  rowTarget?: boolean
  size?: "sm" | "md"
  title?: string
  /** Extra content after the name */
  children?: React.ReactNode
}) {
  const label = active ? `Clear #${tag} filter` : `Filter by #${tag}`
  return (
    <Chip
      tone="tag"
      size={size}
      hue={C.tagColor(tag)}
      active={active}
      // In a row the pill gives way before the first line does: a long
      // tag used to keep its full width and leave the line a dozen characters
      className={cn("relative", rowTarget && "min-w-0 max-w-28 cursor-pointer")}
      title={title ?? (onClick || rowTarget ? label : undefined)}
      aria-label={onClick ? label : undefined}
      aria-pressed={onClick ? !!active : undefined}
      data-tag={rowTarget ? tag : undefined}
      onRemove={onRemove}
      removeLabel={`Remove #${tag}`}
      onClick={
        onClick &&
        ((e) => {
          e.stopPropagation()
          onClick(tag)
        })
      }
    >
      {/* With its #, as it is typed to filter by (the user, 2026-12-30) */}
      #{tag}
      {children}
    </Chip>
  )
}

// A prompt's first `max` tags as chips, the rest folded into a +N chip whose
// tooltip names them. A fragment, so the chips lay out in the caller's row.
export function TagList({
  tags,
  max,
  activeTags,
  onTag,
  rowTarget,
}: {
  tags: readonly string[]
  max: number
  /** Lower-cased #terms in the query; a matching chip renders filled */
  activeTags?: readonly string[]
  onTag?: (tag: string) => void
  /** Plain chips the enclosing row acts on (TagPill) */
  rowTarget?: boolean
}) {
  // When some tags fold into +N, the ones the query filters by come first:
  // under #debug a row whose second tag is debug showed "flow +1", the
  // reason it was in the list hidden inside the +1
  const isActive = (tag: string) => !!activeTags?.includes(tag.toLowerCase())
  const shown = activeTags?.length && tags.length > max ? [...tags].sort((a, b) => +isActive(b) - +isActive(a)) : tags
  return (
    <>
      {shown.slice(0, max).map((tag) => (
        <TagPill key={tag} tag={tag} active={isActive(tag)} onClick={onTag} rowTarget={rowTarget} />
      ))}
      {shown.length > max && (
        <Chip tone="muted" className="tabular-nums" title={shown.slice(max).map((t) => `#${t}`).join(", ")}>
          +{shown.length - max}
        </Chip>
      )}
    </>
  )
}

// {N}: the prompt asks for N values before it pastes. Named in words for a
// screen reader, which would otherwise read the braces out
export function InputsBadge({ inputs, id }: { inputs: readonly string[]; id?: string }) {
  if (!inputs.length) return null
  const asks = `Asks for ${C.plural(inputs.length, "value")} before pasting`
  // The fill-in tint, since that is what it counts; the warn tint's text
  // read 4.1:1 on its 15% ground in light
  return (
    <Chip
      tone="field"
      id={id}
      className="tabular-nums"
      title={`${asks}: ${inputs.join(", ")}`}
      aria-label={asks}
    >
      {"{"}{inputs.length}{"}"}
    </Chip>
  )
}

// How many prompts a pack or group holds, beside its name in either window:
// the bare number, muted, in tabular digits so a column of them lines up.
// `large` is beside an overview's title: 14 px to its 18, about the step the
// 12 px one is under a tree header's 14
// `inset` is the popup's: its counts share a column with key caps and tag
// chips, whose text ends 6 px inside their boxes, so the bare number does too
export function Count({ large, inset, children }: { large?: boolean; inset?: boolean; children: React.ReactNode }) {
  return <span className={cn("shrink-0 font-normal tabular-nums text-muted-foreground", large ? "text-sm" : "text-xs", inset && "mr-1.5")}>{children}</span>
}

// How a search match is marked in a title, in either window: the kit's
// underline, which leaves the text's own colour alone
export const MATCH_HIT = "underline decoration-solid underline-offset-2"

// A title with its matched characters marked. Segments come from core so
// UTF-16 match indices line up with code points (emoji). A <bdi>, since a
// title is the user's text: a Hebrew one keeps its own direction, and one
// pasted in with a direction control can't reorder the chips beside it.
export function HighlightedTitle({ title, indices }: { title: string; indices: number[] | null }) {
  return (
    <bdi className="truncate">
      <MatchText text={title} indices={indices} />
    </bdi>
  )
}

// Text with its matched characters underlined: a title, or the excerpt of a
// body the search found. The caller owns the box and the truncation.
export function MatchText({ text, indices }: { text: string; indices: number[] | null }) {
  if (!indices?.length) return <>{text}</>
  return (
    <>
      {C.highlightSegments(text, indices).map((seg, i) => (
        <span key={i} className={seg.hit ? MATCH_HIT : undefined} data-match={seg.hit || undefined}>
          {seg.text}
        </span>
      ))}
    </>
  )
}

// The box a preview of pasted text sits in, in every window: a grey ground
// (the accent is kept for selection) and the app's 13px text. Height and
// scrolling are the caller's; so is padding where a preview must line up
// with an editor beside it.
export const PREVIEW_BOX =
  "whitespace-pre-wrap break-words rounded-lg bg-secondary/50 p-2.5 text-ui leading-relaxed text-muted-foreground"

// What a preview says about the clipboard beside its text, in every window:
// a *hidden text* badge when it carries characters the preview can't show
// (a web page's hidden instructions, a terminal escape: the paste delivers
// them), and the line count when it has more than one, since the preview
// shows it as one line and a ten-line trace would otherwise read as a
// sentence. Inline chips, so they follow the text wherever it wraps.
// `lines={false}` leaves the count to a caller that shows the lines.
export function ClipboardMarks({ clipboard, lines: showLines = true }: { clipboard: string | null; lines?: boolean }) {
  const hidden = useMemo(() => (clipboard ? C.hiddenChars(clipboard) : []), [clipboard])
  const lines = clipboard && showLines ? C.lineCount(clipboard) : 0
  if (!hidden.length && lines < 2) return null
  return (
    <>
      {hidden.length > 0 && (
        <Chip
          tone="warn"
          size="inline"
          title={`The clipboard holds ${C.describeHidden(hidden)}: they don't show here, but the paste delivers them`}
        >
          hidden text
        </Chip>
      )}
      {lines >= 2 && (
        <Chip tone="muted" size="inline" className="tabular-nums" title={`The clipboard has ${C.plural(lines, "line")}; the preview shows them as one`}>
          {C.plural(lines, "line")}
        </Chip>
      )}
    </>
  )
}

// Prompt text with its placeholders as typed chips, the one renderer for every
// preview. {clipboard} shows the clipboard as it is now (BEHAVIOR.md: it
// expands at paste time, so a preview must show what would go in), on the
// builtin's tint so it still reads as a placeholder; so does a filled-in
// field. Those are the prompt's own words, not labels, so not chips. A config
// parameter shows its saved value when there is one.
// Inserted text is a <bdi>: it is someone else's text inside the prompt's,
// and a direction override copied with it must not reverse the words after
// it (the badge and the Copy button included), nor a Hebrew clipboard flip
// the English around it. Controls in it are shown as ⟨RLO⟩, ⟨ESC⟩ rather
// than obeyed (core's revealControls).
export function PromptTokens({
  text,
  clipboard,
  configValues,
  fieldValues,
}: {
  text: string
  /** The clipboard as it is now; null until it has been read */
  clipboard: string | null
  configValues?: Record<string, string>
  /** Values typed into the fill-in form so far */
  fieldValues?: Record<string, string>
}) {
  return (
    <>
      {C.tokenize(text).map((part, i) => {
        if (part.type === "text") return <span key={i}>{part.value}</span>
        const isClip = part.type === "builtin" && part.name === "clipboard"
        // A clipboard of several lines shows its first and last, on lines
        // of their own and in mono, as the popup's clipboard strip does:
        // flattened into the prompt it read as a sentence and ended
        // mid-trace, before the line that says what broke
        const ends = isClip && clipboard !== null ? C.clipboardEnds(clipboard) : null
        if (ends) {
          return (
            <Fragment key={i}>
              <bdi
                className="inline-block max-w-full rounded-sm bg-(--param-builtin-bg) px-1 py-0.5 align-top font-mono text-xs leading-4 text-foreground"
                title="The clipboard as it is now"
                data-clip
              >
                {ends.head + "\n"}
                {ends.between > 0 && (
                  <span className="text-muted-foreground">{`⋯ ${C.plural(ends.between, "line")} ⋯\n`}</span>
                )}
                {ends.tail}
              </bdi>
              <ClipboardMarks clipboard={clipboard} lines={false} />
            </Fragment>
          )
        }
        const filled =
          isClip && clipboard !== null
            ? C.clipboardPreview(clipboard)
            : part.type === "field" && fieldValues?.[part.name]
              ? C.revealControls(fieldValues[part.name])
              : null
        if (filled !== null) {
          const tint = part.type === "field" ? "bg-(--param-field-bg)" : "bg-(--param-builtin-bg)"
          return (
            <Fragment key={i}>
              <bdi
                className={cn("rounded-sm px-0.5 text-foreground", tint)}
                title={part.type === "field" ? `${part.name}, as filled in` : "The clipboard as it is now"}
                // The popup's preview card scrolls this into view when it opens
                data-clip={isClip || undefined}
              >
                {filled}
              </bdi>
              {isClip && <ClipboardMarks clipboard={clipboard} />}
            </Fragment>
          )
        }
        let label: string
        if (part.type === "bad") {
          label = `${part.name} — not a field`
        } else if (part.type === "config") {
          const v = C.configValue(configValues, part.name).replace(/\s+/g, " ")
          label = v ? (v.length > 40 ? v.slice(0, 40) + "…" : v) : `${part.name} — config (unset)`
        } else {
          // The name alone: a field's colour says it is asked for (it read
          // "goal — fill-in" until 2026-12-30); hovering says it in words
          label = part.name
        }
        return (
          <Chip key={i} tone={part.type} size="inline" title={part.type === "field" ? `Asks for ${part.name} before pasting` : undefined}>
            {label}
          </Chip>
        )
      })}
    </>
  )
}
