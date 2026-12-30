// Promptline's prompt library beside the terminals: click one to paste it into
// the focused terminal. Read-only: Promptline owns snippets.json, so nothing
// here writes it (and a paste from here doesn't count as a use).
// A prompt with fill-in fields opens a form in the panel first, with the popup's
// rules: Enter goes to the next empty field and pastes from the last one,
// Shift+Enter is a new line, and an empty field pastes nothing.
// core.js is Promptline's own ui/core.js plus an export line, so search, order
// and placeholders follow the app; it is written by scripts/herdr-mod.mjs there.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, Popup } from "gpui-base";
import { exec, focused, home, layout, nextCommand, notify, readTextFile, run, theme, watchFolder } from "herdr";
import core from "./core.js";
import { cardLines, findBlock, packNames, parseLibrary, withoutEnter } from "./library.js";

const DEFAULT_PACK = "My prompts";
const FOLDER = "io.github.bekalpaslan.promptline";
const RAIL = 40, WIDTH = 280;
const PINNED = "\u0000pinned";

export default class Promptline extends View {
  init(_props, cx) {
    this.snippets = [];
    this.packs = [];
    this.error = null;
    this.loaded = false;
    this.query = "";
    this.folds = new Set(JSON.parse(localStorage.getItem("folds") ?? "[]"));
    this.form = null;
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Search prompts" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); cx.notify(); });
    cx.spawn(async (cx) => {
      this.dir = await this.findFolder();
      for (;;) {
        // Watch before reading, so a save during the read isn't missed.
        const change = watchFolder(this.dir).then(() => true, () => false);
        await this.load();
        cx.notify();
        if (!(await change)) {
          await cx.sleep(10000);
          if (!this.snippets.length) this.dir = await this.findFolder();
        } else await cx.sleep(150); // let a save's temp file and rename settle
      }
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "toggle") this.toggle();
        else if (command === "search") {
          if (this.narrow()) this.toggle();
          this.closeForm();
          this.input.focus();
        }
        cx.notify();
      }
    });
  }

  // The usual place first. Only when the library isn't there is Windows asked
  // where this person's application data is (a work computer can move it).
  async findFolder() {
    const usual = `${home()}/AppData/Roaming/${FOLDER}`;
    try {
      if (await readTextFile(`${usual}/snippets.json`) !== null) return usual;
      const { stdout } = await exec("cmd.exe", ["/d", "/c", "echo %APPDATA%"]);
      const root = stdout.trim();
      if (root && !root.includes("%")) return `${root}/${FOLDER}`;
    } catch { /* not Windows, or unreadable: load() says so */ }
    return usual;
  }

  async load() {
    try {
      const library = await readTextFile(`${this.dir}/snippets.json`);
      if (library === null) throw new Error("No Promptline library on this computer. Install Promptline from promptline.cc and start it once.");
      this.snippets = parseLibrary(library).filter((s) => !core.isEmptyDraft(s));
      this.packs = packNames(await readTextFile(`${this.dir}/config.json`).catch(() => null) ?? "{}");
      this.error = null;
    } catch (e) {
      // The last good list stays; the next change to the folder reads it again.
      this.error = String(e?.message ?? e);
    }
    this.loaded = true;
  }

  // Docked beside the terminals the panel folds to a rail, like the sidebar.
  // In a stack or a column its width isn't its own, so there it doesn't fold.
  block() {
    const hit = findBlock(layout(), "promptline");
    return hit?.parent === "row" ? hit.node : null;
  }

  narrow() {
    const px = this.block()?.size?.px;
    return typeof px === "number" && px < 120;
  }

  toggle() {
    const node = this.block();
    if (!node) return;
    if (this.narrow()) run("layout.resize", { id: node.id, px: Number(localStorage.getItem("width")) || WIDTH });
    else {
      if (typeof node.size?.px === "number") localStorage.setItem("width", String(node.size.px));
      run("layout.resize", { id: node.id, px: RAIL });
    }
  }

  fold(key, cx) {
    if (!this.folds.delete(key)) this.folds.add(key);
    localStorage.setItem("folds", JSON.stringify([...this.folds]));
    cx.notify();
  }

  // The card opens once the pointer rests on a row, and moves on at once while
  // it is open. Leaving waits a moment, so crossing to the next row keeps it.
  hover(key, over, cx) {
    if (over) this.over = key;
    else if (this.over === key) this.over = null;
    else return;
    const want = this.over;
    cx.timer.after(!want ? 80 : this.card ? 0 : 450, (cx) => {
      if (this.over !== want || this.card === want) return;
      this.card = want;
      cx.notify();
    });
  }

  pick(s, cx) {
    this.over = this.card = null;
    cx.notify();
    const base = core.downgradeUnsetConfig(core.expandConfig(s.text, s.configValues));
    const names = core.customFields(base);
    if (!names.length) return this.send(s, base, cx);
    this.closeForm();
    const form = this.form = { s, base, at: 0, fields: names.map((name) => ({ name, value: "" })) };
    form.fields.forEach((field, i) => {
      const input = field.input = TextareaState.new({ placeholder: "Empty: pastes nothing", rows: 1 });
      input.set_auto_grow(1, 4);
      input.on("focus", (_e, cx) => { form.at = i; cx.notify(); });
      input.on("change", (_e, cx) => { field.before = field.value; field.value = input.value(); cx.notify(); });
      input.on("submit", (e, cx) => {
        if (this.form !== form || e.shift) return;
        const typed = withoutEnter(field.before ?? "", input.value());
        if (typed !== null) { input.set_value(typed); field.value = field.before = typed; }
        const next = e.secondary ? -1 : core.nextEmptyField(names, this.values(), i);
        if (next === -1) this.submit(cx);
        else { form.fields[next].input.focus(); cx.notify(); }
      });
    });
    form.fields[0].input.focus();
    cx.notify();
  }

  values() {
    return Object.fromEntries(this.form.fields.map((f) => [f.name, f.value]));
  }

  closeForm() {
    const form = this.form;
    if (!form) return;
    this.form = null;
    for (const f of form.fields) { f.input.blur(); f.input.release(); }
  }

  submit(cx) {
    if (!this.form) return;
    // With no terminal the form stays, so what was typed isn't lost.
    if (!focused()?.terminal) return this.noTerminal();
    const { s, base } = this.form;
    const text = core.fillFields(base, this.values());
    this.closeForm();
    this.send(s, text, cx);
    cx.notify();
  }

  noTerminal() {
    notify({ title: "No terminal to paste into", body: "Click a terminal first.", level: "warning" });
  }

  // `filled`: the text with its config values and fields in; only {date},
  // {time} and {clipboard} are left to expand.
  send(s, filled, cx) {
    const terminal = focused()?.terminal;
    if (!terminal) return this.noTerminal();
    // The last prompt pasted stays on the clipboard; {clipboard} means what was there before it.
    let clip = cx.read_from_clipboard() ?? "";
    if (this.sent !== undefined && clip === this.sent) clip = this.source;
    const text = core.expandBuiltins(filled).split("{clipboard}").join(clip);
    this.source = clip;
    this.sent = text;
    cx.write_to_clipboard(text);
    this.input.blur();
    cx.spawn(async (cx) => {
      await cx.sleep(40); // the keyboard goes back to the terminal first
      if (focused()?.terminal !== terminal) return;
      run("terminal.paste");
      if (!s.autoEnter) return;
      await cx.sleep(150);
      run("terminal.send_key", { keys: "enter", terminal });
    });
  }

  cardView(s, asks, t) {
    // What a click pastes: saved config values and the date are in, fields and
    // {clipboard} stay as names (the clipboard can be private).
    const base = core.expandBuiltins(core.downgradeUnsetConfig(core.expandConfig(s.text, s.configValues)));
    const { lines, cut } = cardLines(core.tokenize(base), 12, 700);
    const ink = { field: t.accent, builtin: t.ansi6 };
    const does = asks ? `Asks for ${core.plural(asks, "value")}, then ${s.autoEnter ? "pastes and presses Enter" : "pastes"}`
      : s.autoEnter ? "Pastes and presses Enter" : "Pastes into the focused terminal";
    return v_flex().w(380).rounded(9).border_1().border_color(t.border).bg(t.popover).shadow_lg().text_size(12.5).text_color(t.muted)
      .child(div().px(12).pt(10).pb(6).font_medium().text_color(t.foreground).child(s.title))
      .child(v_flex().px(12).pb(10).children(lines.map((words) => h_flex().w_full().min_h(18).flex_wrap()
        .children(words.map((w) => div().max_w(354).line_height("18px").text_color(ink[w.type] ?? t.muted).child(w.text)))))
        .when(cut, (el) => el.child(div().text_color(t.dim).child("…"))))
      .child(div().px(12).py(7).border_t(1).border_color(t.border).text_size(11.5).text_color(t.dim).child(does));
  }

  row(s, where, depth, t) {
    const asks = core.requiredInputs(s).length;
    const key = `${where}-${s.id}`;
    return h_flex().id(key).relative().on_hover((over, cx) => this.hover(key, over, cx)).h(26).flex_none().pl(8 + depth * 14).pr(8).gap(7).items_center().rounded(7)
      .text_color(t.muted).cursor_pointer()
      .hover((h) => h.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => this.pick(s, cx))
      .child(div().flex_1().min_w(0).truncate().child(s.title))
      .when(asks > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.accent).child(`{${asks}}`)))
      .when(Boolean(s.autoEnter), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("↵")))
      // Pinned to the row's left edge, so it opens over the terminals and never over the list.
      .when(this.card === key, (el) => el.child(div().absolute().left(-12).top(0)
        .child(Popup.new(`card-${key}`, div().w(1).h(1)).anchor("top_right").content(this.cardView(s, asks, t)))));
  }

  header(key, name, count, depth, t) {
    const open = !this.folds.has(key);
    return h_flex().id(`head-${key}`).h(28).flex_none().pl(4 + depth * 14).pr(8).gap(5).items_center().rounded(7)
      .cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_e, cx) => this.fold(key, cx))
      .child(svg(`mods/promptline/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(name))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(String(count)));
  }

  rows(t) {
    if (this.query.trim()) return core.rankSnippets(this.query, this.snippets).map(({ s }) => this.row(s, "hit", 0, t));
    const out = [];
    const pins = core.rankSnippets("", this.snippets).filter(({ s }) => s.pinned);
    if (pins.length) {
      out.push(this.header(PINNED, "Pinned", pins.length, 0, t));
      if (!this.folds.has(PINNED)) out.push(...pins.map(({ s }) => this.row(s, "pin", 1, t)));
    }
    for (const pack of core.packTree(this.snippets, this.packs, DEFAULT_PACK)) {
      if (!pack.count) continue;
      const key = `pack:${pack.name}`;
      out.push(this.header(key, pack.name, pack.count, 0, t));
      if (this.folds.has(key)) continue;
      out.push(...pack.ungrouped.map((s) => this.row(s, "row", 1, t)));
      for (const g of pack.groups) {
        const gk = `group:${core.groupKey(pack.name, g.name)}`;
        out.push(this.header(gk, g.name, g.items.length, 1, t));
        if (!this.folds.has(gk)) out.push(...g.items.map((s) => this.row(s, "row", 2, t)));
      }
    }
    return out;
  }

  formView(t) {
    const { s, base, fields, at } = this.form;
    const empty = fields.filter((f) => !f.value.trim()).length;
    const label = (text) => div().pb(4).text_size(11.5).text_color(t.dim).child(text);
    const cancel = (cx) => { this.closeForm(); cx.notify(); };
    // Filled fields show their value, empty ones keep their {name}.
    const preview = core.expandBuiltins(core.fillFields(base, Object.fromEntries(fields.filter((f) => f.value.trim()).map((f) => [f.name, f.value]))));
    return v_flex().id("promptline-form").track_focus(this.handle).size_full().bg(t.background).min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); cancel(cx); } })
      .child(h_flex().h(32).flex_none().px(10).gap(6).items_center().text_size(12.5)
        .child(div().id("promptline-back").px(4).rounded(5).cursor_pointer().text_color(t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground))
          .tooltip("Back to the list (Esc)").on_click((_e, cx) => cancel(cx)).child("←"))
        .child(div().flex_1().min_w(0).truncate().font_medium().child(s.title)))
      .child(v_flex().id("promptline-fields").flex_1().min_h(0).overflow_y_scrollbar().px(10).pt(6).pb(10).gap(12)
        .children(fields.map((f, i) => v_flex().id(`field-${f.name}`).flex_none()
          .child(label(core.fieldLabel(f.name)))
          .child(Textarea.new(f.input).w_full().px(10).py(6).rounded(8).border_1().border_color(i === at ? t.accent : t.border).bg(t.background).text_size(12.5).text_color(t.foreground))))
        .child(v_flex().flex_none().child(label("Will paste"))
          .child(div().w_full().p(10).rounded(8).bg(t.surface).text_size(12).text_color(t.muted).child(preview))))
      .child(div().flex_none().px(10).py(10)
        .child(h_flex().id("promptline-submit").h(32).items_center().justify_center().rounded(8).bg(t.solid).text_color(t.solid_foreground).text_size(12.5).font_medium()
          .cursor_pointer().hover((h) => h.opacity(0.88)).on_click((_e, cx) => this.submit(cx))
          .child(`${s.autoEnter ? "Paste and send" : "Paste"}${empty ? ` with ${core.plural(empty, "field")} empty` : ""}`)));
  }

  render() {
    const t = theme();
    const icon = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(7)
      .cursor_pointer().text_color(t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground)).tooltip(label).on_click(action)
      .child(svg("mods/promptline/prompts.svg").size(15));
    if (this.narrow()) return v_flex().id("promptline-rail").size_full().pt(6).items_center().bg(t.background)
      .child(icon("promptline-open", "Open Promptline prompts", () => this.toggle()));
    if (this.form) return this.formView(t);
    const rows = this.rows(t);
    const empty = this.query.trim() ? "No matching prompts" : this.loaded ? "No prompts yet" : "Loading prompts…";
    return v_flex().id("promptline").size_full().bg(t.background).min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .child(h_flex().h(36).flex_none().pl(14).pr(8).gap(6).items_center().text_size(12.5)
        .child(div().flex_1().font_medium().child("Prompts"))
        .child(div().text_color(t.dim).child(String(this.snippets.length)))
        .when(Boolean(this.block()), (el) => el.child(icon("promptline-fold", "Fold Promptline prompts", () => this.toggle()))))
      .child(h_flex().flex_none().px(10).pb(6)
        .child(Input.new(this.input).flex_1().h(30).px(10).rounded(8).border_1().border_color(t.border).bg(t.background).text_size(12.5).text_color(t.foreground)))
      .when(Boolean(this.error), (el) => el.child(div().flex_none().px(14).pb(6).text_size(12).text_color(t.blocked).child(this.error)))
      .child(v_flex().id("promptline-list").flex_1().min_h(0).overflow_y_scrollbar().px(6).pb(6).children(rows)
        .when(!rows.length && !this.error, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child(empty))));
  }
}
