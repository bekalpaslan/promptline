import { useEffect, useMemo, useRef, useState } from "react"
import { RiAddLine } from "@remixicon/react"
import { C, type Snippet } from "@/lib/core"
import { DEFAULT_PACK } from "@/lib/library"
import { cn } from "@/lib/utils"
import { fieldVariants } from "@/components/field"
import { Chip } from "@/components/prompt-bits"
import { useManager } from "./state"
import { atButton, useCtxMenu, type CtxItem } from "./ctx-menu"
import { say, sayErr } from "./status"

const BUILTIN_PARAMS = ["clipboard", "date", "time"]
// Library names the insert menu lists before the typed name covers the rest
const MAX_INSERT_NAMES = 6
// A parameter name is lowercase letters, digits and underscores, never
// starting with a digit (isValidParam in core); what the user typed is folded
// into that, and the insert menu says what landed when the fold changed it
const paramName = (raw: string) =>
  raw.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^[_0-9]+|_+$/g, "")

// One group of the card: its heading, its chips, and what goes under them
function Group({ label, below, children }: { label: string; below?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1.5">
      <span className="section-label">{label}</span>
      <div className="flex flex-wrap items-center gap-1.5">{children}</div>
      {below}
    </div>
  )
}

// Placeholders: only what this prompt's text holds, each a chip of
// its kind with an inline × that takes the token out of the text,
// and one way to add more. A card that listed every name in the
// library offered thirteen chips to a prompt that used one. A new prompt is
// the exception: it holds none, so the built-ins and its pack's names are
// laid out in their groups, a click each.
export function ParamsPanel({
  snippet,
  text,
  textRef,
  configValues,
  onText,
  onConfigValue,
}: {
  /** The prompt as the store has it: which pack it is in, and whether it opened as a new one */
  snippet: Snippet
  /** The prompt's text as it is in the field now */
  text: string
  /** The field, for the caret an inserted token goes at */
  textRef: React.RefObject<HTMLTextAreaElement | null>
  configValues: Record<string, string>
  /** The text's edit (a token inserted or removed): the editor sets it and schedules the save */
  onText: (next: string) => void
  /** A config parameter's value as typed: the editor stores it and schedules the save */
  onConfigValue: (name: string, value: string) => void
}) {
  const m = useManager()
  const insert = useCtxMenu()
  // The names the library uses, offered by the insert menu most-used first
  // (by how many prompts hold each) and capped at six, the typed name
  // covering the rest; a numbered copy of one of them ({goal_2}) is left
  // out, since the + on {goal}'s chip makes it
  const libraryParams = useMemo(() => C.usedPlaceholders(m.snippets).map((p) => p.name), [m.snippets])
  // A new prompt starts with the insert menu's names laid out, since nothing
  // in it says yet what a placeholder is. Decided when the prompt opens (the
  // editor remounts per prompt) and kept while it's being written, so the
  // lines don't go at the first word; the next time it opens, the card is
  // only what the text holds
  const [isNew] = useState(() => C.isEmptyDraft(snippet))
  const pack = snippet.pack || DEFAULT_PACK
  const packParams = useMemo(
    () => (isNew ? C.usedPlaceholders(m.snippets.filter((s) => s.id !== snippet.id && (s.pack || DEFAULT_PACK) === pack)) : []),
    [isNew, m.snippets, snippet.id, pack]
  )

  const { builtinsInText, fieldsInText } = useMemo(() => {
    const builtins: string[] = []
    const fields: string[] = []
    for (const part of C.tokenize(text)) {
      if (part.type === "builtin" && !builtins.includes(part.name)) builtins.push(part.name)
      else if (part.type === "field" && !fields.includes(part.name)) fields.push(part.name)
    }
    return { builtinsInText: builtins, fieldsInText: fields }
  }, [text])
  const configNames = C.configNames(text)

  // Whether the text has had the caret since the prompt opened. Until then the
  // field reports one at 0, which nobody put there: a token goes at the end
  const placed = useRef(false)
  useEffect(() => {
    const el = textRef.current
    const onFocus = () => { placed.current = true }
    if (el && document.activeElement === el) onFocus()
    el?.addEventListener("focus", onFocus)
    return () => el?.removeEventListener("focus", onFocus)
  }, [textRef])

  // Typed into the field, not set over it, so Ctrl+Z takes it back out along
  // with whatever was written before; setting the value wipes the browser's
  // undo. execCommand is the only way in, and its input event is what carries
  // the text to the editor. Focus ends in the text, for a × as well, whose
  // button goes with its chip
  const editText = (next: string, caret?: number) => {
    const el = textRef.current
    if (!el) return onText(next)
    const { start, end, insert } = C.textChange(text, next)
    el.focus()
    el.setSelectionRange(start, end)
    const typed = insert ? document.execCommand("insertText", false, insert) : document.execCommand("delete")
    if (!typed) onText(next)
    const at = caret ?? start + insert.length
    el.setSelectionRange(at, at)
    // Again once the menu it came from has closed and given focus back
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(at, at)
    })
  }

  const insertParam = (name: string, asConfig: boolean) => {
    const token = asConfig ? `{{${name}}}` : `{${name}}`
    const el = textRef.current
    const at = placed.current && el ? [el.selectionStart, el.selectionEnd] : [text.length, text.length]
    const { text: next, caret } = C.insertToken(text, at[0], at[1], token, !placed.current)
    editText(next, caret)
  }

  // Only the whitespace around the token is tidied (core), never the rest of
  // the text: a global collapse flattened the indentation of code in prompts
  const removeParam = (name: string) => editText(C.removeParamToken(text, name))

  const inText = new Set([...builtinsInText, ...fieldsInText, ...configNames])
  // What a new prompt is offered in each group, less what its text holds
  const offerSystem = isNew ? BUILTIN_PARAMS.filter((n) => !inText.has(n)).map((name) => ({ name, config: false })) : []
  const offerCustom = packParams.filter((p) => !inText.has(p.name)).slice(0, MAX_INSERT_NAMES)
  const offerChip = (p: { name: string; config: boolean }) => {
    const token = p.config ? `{{${p.name}}}` : `{${p.name}}`
    return (
      <Chip key={`offer-${p.name}`} add size="md" title={`Insert ${token} at the cursor`} aria-label={`Insert ${token}`} onClick={() => insertParam(p.name, p.config)}>
        {token}
      </Chip>
    )
  }

  // The insert menu: a name to type, then the built-ins and the library's
  // names the text doesn't hold yet. {{name}} typed in braces is a config
  // parameter; anything else is a fill-in field
  const openInsert = (x: number, y: number) => {
    const offer = (names: string[], asConfig = false): CtxItem[] =>
      names.filter((n) => !inText.has(n)).map((n) => ({ kind: "item", label: asConfig ? `{{${n}}}` : `{${n}}`, run: () => insertParam(n, asConfig) }))
    const builtins = offer(BUILTIN_PARAMS)
    const library = offer(libraryParams).slice(0, MAX_INSERT_NAMES)
    insert.open(x, y, [
      { kind: "header", text: "Insert a placeholder" },
      {
        kind: "input",
        placeholder: "name — Enter inserts it",
        onSubmit: (raw) => {
          const asConfig = /^\{\{.*\}\}$/.test(raw)
          const name = paramName(raw.replace(/^\{+|\}+$/g, ""))
          if (!name) {
            if (raw) sayErr("A name is lowercase letters, digits and _, not starting with a digit")
            return
          }
          insertParam(name, asConfig)
          if (name !== raw.replace(/^\{+|\}+$/g, "").trim()) say(`Inserted ${asConfig ? `{{${name}}}` : `{${name}}`}`)
        },
      },
      // The rule under the input, in the name-label's quiet ink, where the
      // placeholder used to clip before it reached it
      { kind: "header", text: "{name} asks each time; {{name}} saves a value", name: true },
      ...(builtins.length ? [{ kind: "header", text: "System" } satisfies CtxItem, ...builtins] : []),
      ...(library.length ? [{ kind: "header", text: "Custom" } satisfies CtxItem, ...library] : []),
    ])
  }

  return (
    <div className="module flex flex-col gap-3">
      <span className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground">
        <span className="section-title">Placeholders</span>
        <span>· filled in, or asked for, when it pastes</span>
      </span>
      {/* The insert menu's two groups, headed as it heads them. System has
          nothing to add of its own, so it goes when it is empty; Custom
          always stands, since the insert chip is in it */}
      {(builtinsInText.length > 0 || offerSystem.length > 0) && (
        <Group label="System">
          {builtinsInText.map((name) => (
            <Chip
              key={name}
              tone="builtin"
              size="md"
              title={`{${name}} is filled in when pasting`}
              onRemove={() => removeParam(name)}
              removeLabel={`Remove {${name}} from the text`}
            >
              {`{${name}}`}
            </Chip>
          ))}
          {offerSystem.map(offerChip)}
        </Group>
      )}
      <Group
        label="Custom"
        below={configNames.length > 0 && (
          <div className="flex flex-col gap-1.5">
            {configNames.map((name) => (
              <div key={name} className="flex items-center gap-3">
                <span className="flex min-w-32">
                  <Chip
                    tone="config"
                    size="md"
                    title={`{{${name}}} pastes the value saved here without asking`}
                    onRemove={() => removeParam(name)}
                    removeLabel={`Remove {{${name}}} from the text`}
                  >
                    {`{{${name}}}`}
                  </Chip>
                </span>
                <input
                  value={C.configValue(configValues, name)}
                  spellCheck={false}
                  placeholder="(unset — will ask as a fill-in field)"
                  aria-label={`Value for {{${name}}}`}
                  className={cn(fieldVariants({ size: "sm" }), "flex-1")}
                  onChange={(e) => onConfigValue(name, e.target.value)}
                />
              </div>
            ))}
          </div>
        )}
      >
        {fieldsInText.map((name) => {
          // Writing {goal} twice pastes one value in both places; a field
          // that should ask again gets a numbered copy ({goal_2}), which + inserts
          const copy = C.nextCopyName(name, text)
          return (
            <Chip
              key={name}
              tone="field"
              size="md"
              title={`{${name}} asks for a value before pasting`}
              onRemove={() => removeParam(name)}
              removeLabel={`Remove {${name}} from the text`}
            >
              {`{${name}}`}
              <button
                type="button"
                title={`Insert {${copy}}: another ${copy.replace(/_\d+$/, "")} with its own value (writing {${name}} again reuses the same one)`}
                aria-label={`Insert {${copy}}`}
                className="flex cursor-pointer rounded-sm opacity-70 focus-ring hover:bg-background/40 hover:opacity-100 focus-visible:opacity-100"
                onClick={() => insertParam(copy, false)}
              >
                <RiAddLine className="size-3" />
              </button>
            </Chip>
          )
        })}
        {offerCustom.map(offerChip)}
        <Chip add size="md" title="Insert a placeholder at the cursor" aria-label="Insert a placeholder" aria-haspopup="menu" onClick={(e) => openInsert(...atButton(e as React.MouseEvent<HTMLElement>))}>
          insert…
        </Chip>
      </Group>
      {insert.element}
    </div>
  )
}
