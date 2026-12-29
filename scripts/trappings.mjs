import {MODULE_ID, effectsAPI, report} from "./constants.mjs";
import {t} from "./i18n.mjs";

const label = key => t(`swade-better-powers.UI.${key}`);
const sets = item => (item.getFlag(MODULE_ID, "trappingSets") ?? []).map(({id, trappings}) => ({id, trappings}));
const trappingList = value => [...new Set(String(value ?? "").split(/[,\n]/).map(entry => entry.trim()).filter(Boolean))];
const templates = () => game.modules.get("swade-better-templates")?.api;

function button(text, click) {
  const control = document.createElement("button");
  control.type = "button";
  control.textContent = text;
  control.addEventListener("click", click);
  return control;
}

function section(key, className) {
  const fieldset = document.createElement("fieldset");
  fieldset.className = className;
  const legend = document.createElement("legend");
  legend.textContent = label(key);
  fieldset.append(legend);
  return fieldset;
}

function field(text, control) {
  const row = document.createElement("label");
  row.className = "sbp-trapping-field";
  const caption = document.createElement("span");
  caption.textContent = text;
  row.append(caption, control);
  return row;
}

function textInput(value, name) {
  const input = document.createElement("input");
  input.type = "text";
  input.defaultValue = value;
  input.autocomplete = "off";
  if (name) input.name = name;
  return input;
}

async function editSet(item, current) {
  const content = document.createElement("div");
  const values = textInput(current?.trappings.join(", ") ?? "", "trappings");
  values.required = true;
  values.placeholder = label("TrappingListExample");
  content.append(field(label("Trappings"), values));
  const next = await foundry.applications.api.DialogV2.prompt({
    window: {title: label(current ? "EditTrappingSet" : "AddTrappingSet")},
    content, rejectClose: false,
    render: (_event, dialog) => addDamageTypePicker(dialog.element.querySelector(".dialog-content"), dialog.element.querySelector('[name="trappings"]')),
    ok: {label: game.i18n.localize("Save"), callback: (_event, control) => ({
      id: current?.id ?? foundry.utils.randomID(),
      trappings: trappingList(control.form.elements.trappings.value)
    })}
  });
  if (!next?.trappings.length) return;
  const saved = sets(item);
  await item.setFlag(MODULE_ID, "trappingSets", current
    ? saved.map(entry => entry.id === current.id ? next : entry)
    : [...saved, next]);
}

export function insertTrappingSets(item, anchor) {
  const editor = section("TrappingSets", "sbp-trapping-sets");
  for (const entry of sets(item)) {
    const row = document.createElement("div");
    row.className = "sbp-trapping-set";
    const description = document.createElement("span");
    description.textContent = entry.trappings.join(", ");
    row.append(description, button(game.i18n.localize("Edit"), () => void editSet(item, entry).catch(report)),
      button(game.i18n.localize("Delete"), () => void item.setFlag(MODULE_ID, "trappingSets",
        sets(item).filter(set => set.id !== entry.id)).catch(report)));
    editor.append(row);
  }
  editor.append(button(label("AddTrappingSet"), () => void editSet(item).catch(report)));
  anchor.after(editor);
}

function addTrappingSuggestions(input, presets, choose) {
  const picker = document.createElement("div");
  picker.className = "presets sbs-power-presets sbp-trapping-picker";
  const field = document.createElement("div");
  field.className = "sbp-trapping-input";
  input.before(picker);
  picker.append(field);
  const dropdown = document.createElement("div");
  dropdown.className = "dropdown collapsed";
  const list = document.createElement("ul");
  list.id = `sbp-trapping-suggestions-${foundry.utils.randomID()}`;
  list.className = "selections unmarked-list";
  list.setAttribute("role", "listbox");
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "none");
  input.setAttribute("aria-controls", list.id);
  const toggle = button("", () => {
    if (dropdown.hidden) {
      input.focus();
      show();
    } else close();
  });
  toggle.className = "sbp-trapping-toggle";
  toggle.setAttribute("aria-label", label("ShowTrappingSets"));
  toggle.setAttribute("aria-controls", list.id);
  toggle.setAttribute("aria-haspopup", "listbox");
  toggle.innerHTML = '<i class="fa-solid fa-caret-right" aria-hidden="true"></i>';
  field.append(input, toggle);
  dropdown.append(list);
  picker.append(dropdown);
  let active = -1;
  let outside;
  const setOpen = open => {
    dropdown.hidden = !open;
    dropdown.classList.toggle("collapsed", !open);
    input.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-expanded", String(open));
    toggle.firstElementChild.classList.toggle("rotate", open);
  };
  const close = () => {
    outside?.abort();
    setOpen(false);
    input.removeAttribute("aria-activedescendant");
    options[active]?.setAttribute("aria-selected", "false");
    active = -1;
  };
  const select = value => {
    input.value = value;
    close();
    choose();
  };
  const options = presets.map((value, index) => {
    const row = document.createElement("li");
    row.className = "modifier";
    row.setAttribute("role", "presentation");
    const option = button(value, () => select(value));
    option.className = "add-preset";
    option.id = `${list.id}-${index}`;
    option.tabIndex = -1;
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", "false");
    option.addEventListener("mousedown", event => event.preventDefault());
    row.append(option);
    list.append(row);
    return option;
  });
  const show = () => {
    setOpen(true);
    outside = new AbortController();
    input.ownerDocument.addEventListener("pointerdown", event => {
      if (!picker.contains(event.target)) close();
    }, {capture: true, signal: outside.signal});
  };
  close();
  picker.addEventListener("focusout", event => {
    if (!picker.contains(event.relatedTarget)) close();
  });
  input.addEventListener("input", close);
  input.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape" && !dropdown.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      if (dropdown.hidden) show();
      const step = event.key === "ArrowDown" ? 1 : -1;
      options[active]?.setAttribute("aria-selected", "false");
      active = active < 0 ? (step === 1 ? 0 : options.length - 1) : (active + step + options.length) % options.length;
      const option = options[active];
      option.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", option.id);
      option.scrollIntoView({block: "nearest"});
    } else if (event.key === "Enter" && active >= 0) {
      select(options[active].textContent);
    }
  });
}

function addDamageTypePicker(container, input) {
  const effects = effectsAPI();
  if (effects?.pickDamageType) container.append(button(game.i18n.localize("SBE.DamageTypes.Pick"),
    () => effects.pickDamageType(input)));
}

export function createCastTrappingFields(item, getOverrides, save) {
  const editor = section("Trappings", "sbp-cast-trappings");
  const templateFields = templates()?.castFlagFields?.(item) ?? [];
  const original = trappingList([item.system.trapping, ...templateFields.map(({value}) => value)].join(", ")).join(", ");
  const override = getOverrides()?.power;
  const input = textInput(override?.join(", ") ?? original);
  input.placeholder = label("TrappingListExample");
  input.setAttribute("aria-label", label("Trappings"));
  const commit = ({useSet = false} = {}) => {
    const power = trappingList(input.value);
    const value = power.join(", ");
    if (value === original && !useSet) {
      save({});
      return;
    }
    const template = Object.fromEntries(templateFields.map(({key}) => [key, value]));
    save({power, ...(templateFields.length && {template})});
  };
  editor.append(input);
  const presets = [...new Set(sets(item).map(({trappings}) => trappings.join(", ")).filter(Boolean))];
  if (presets.length) addTrappingSuggestions(input, presets, () => commit({useSet: true}));
  addDamageTypePicker(editor, input);
  input.addEventListener("input", () => commit());
  editor.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.stopPropagation();
    if (event.target instanceof HTMLInputElement) event.preventDefault();
  });
  return editor;
}

const editors = new WeakMap();
export function renderCastTrappings(app, root, cast, updateModifiers) {
  const formula = root.querySelector("fieldset.formula");
  if (!formula || root.querySelector(".sbp-cast-trappings")) return;
  if (editors.has(app)) {
    formula.before(editors.get(app));
    return;
  }
  const editor = createCastTrappingFields(app.ctx.item, () => cast.trappings, changes => {
    const before = cast.trappings?.power;
    cast.trappings = changes;
    if (JSON.stringify(before) === JSON.stringify(changes.power)) return;
    const effects = effectsAPI();
    const changed = effects?.refreshPowerTrappings?.(app.ctx.roll, app.modifiers, changes.power);
    const preparation = app.modifiers.find(mod => mod.sbpPreparation)?.value;
    updateModifiers();
    if (!changed && preparation === app.modifiers.find(mod => mod.sbpPreparation)?.value) return;
    const previousMode = root.querySelector("#messageMode")?.value;
    const previousMap = root.querySelector('input[name="map"]:checked')?.value;
    const focused = document.activeElement;
    const selection = focused instanceof HTMLInputElement ? [focused.selectionStart, focused.selectionEnd] : null;
    void app.render().then(() => {
      const mode = app.element?.querySelector("#messageMode");
      if (mode && previousMode !== undefined) mode.value = previousMode;
      if (previousMap !== undefined && app.element) {
        const map = [...app.element.querySelectorAll('input[name="map"]')].find(input => input.value === previousMap);
        if (map) map.checked = true;
      }
      if (!editor.contains(focused) || !editor.isConnected) return;
      focused.focus();
      if (selection) focused.setSelectionRange(...selection);
    }).catch(report);
  });
  // Keep the actual inputs across native modifier toggles and formula refreshes.
  editors.set(app, editor);
  formula.before(editor);
}
