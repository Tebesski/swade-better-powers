import {t as sbsI18n} from "./i18n.mjs";
import {effectsAPI} from "./constants.mjs";
import {getModifiers, modifierCostLabel, powerPointBreakdown} from "./powers-data.mjs";
import {castingPenalty, noPP, preparation} from "./power-rules.mjs";
import {installCastingChat} from "./casting-chat.mjs";
import {rollCast, updateCast} from "./cast-results.mjs";
import {importSwadeTools} from "./tools-imports.mjs";
import {createCastTrappingFields, renderCastTrappings} from "./trappings.mjs";

export function selectedChoices(power, selected) {
  return selected.size ? resolveChoices(getModifiers(power), selected) : [];
}

function resolveChoices(available, selected) {
  if (!selected?.size) return [];
  return available.flatMap(modifier => {
    const option = modifier.options.find(option => option.id === selected.get(modifier.id));
    return option ? [{modifier, option}] : [];
  });
}
const totalCost = choices => choices.reduce((sum, choice) => sum + choice.option.cost, 0);
export const choicesCost = (power, selected) => totalCost(selectedChoices(power, selected));
const castingBreakdown = (power, choices, total) => powerPointBreakdown(power.name, power.system.ppModifiers.cost,
  choices.map(({modifier, option}) => ({name: `${modifier.name}${option.label ? ` — ${option.label}` : ""}`, cost: option.cost})), total);

function buildChooser(power, available, selected, changed) {
  const noPowerPoints = noPP(power);
  const panel = document.createElement("div");
  panel.className = "presets sbs-power-presets sbs-casting-modifiers";
  const toggle = document.createElement("button"); toggle.type = "button"; toggle.className = "toggle-list";
  toggle.innerHTML = `<i class="fa-solid fa-caret-right" inert></i> ${sbsI18n("swade-better-powers.UI.ChooseaPowerModifier_de2733d68d")}`;
  const dropdown = document.createElement("div"); dropdown.className = "dropdown collapsed";
  dropdown.hidden = true;
  toggle.setAttribute("aria-expanded", "false");
  const search = document.createElement("input");
  search.type = "search";
  search.className = "searchBox";
  search.autocomplete = "off";
  search.placeholder = game.i18n.localize("FILES.Search");
  search.setAttribute("aria-label", sbsI18n("swade-better-powers.UI.SearchPowerModifiers"));
  search.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
  });
  const list = document.createElement("ol"); list.className = "selections unmarked-list";
  const empty = document.createElement("li");
  empty.textContent = sbsI18n("swade-better-powers.UI.NoMatchingPowerModifiers");
  empty.hidden = true;
  const groups = [];
  const setOpen = open => {
    dropdown.hidden = !open;
    dropdown.classList.toggle("collapsed", !open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.querySelector("i").classList.toggle("rotate", open);
  };
  const chips = document.createElement("div"); chips.className = "sbs-chosen-modifiers";
  const total = document.createElement("div"); total.className = "sbs-casting-total";
  const refresh = () => {
    chips.replaceChildren();
    for (const {modifier, option} of resolveChoices(available, selected)) {
      const button = document.createElement("button"); button.type = "button";
      button.textContent = `${modifier.name}: ${option.label || modifier.name} (${modifierCostLabel(option, noPowerPoints)}) ×`;
      button.title = sbsI18n("swade-better-powers.UI.Removethismodifierfromthiscasting_3d8bd537a9");
      button.addEventListener("click", event => {event.preventDefault(); event.stopPropagation(); selected.delete(modifier.id); changed(); refresh();});
      chips.append(button);
    }
  };
  for (const modifier of available) {
    const group = document.createElement("li"); group.className = "group-header"; group.textContent = modifier.name; group.dataset.group = modifier.id;
    const options = [];
    groups.push({group, options, name: modifier.name.toLocaleLowerCase()});
    list.append(group);
    for (const option of modifier.options) {
      const row = document.createElement("li"); row.className = "modifier"; row.dataset.group = modifier.id;
      const button = document.createElement("button"); button.type = "button"; button.className = "add-preset";
      button.textContent = `${option.label || modifier.name} (${modifierCostLabel(option, noPowerPoints)})`;
      button.dataset.modifierId = modifier.id; button.dataset.optionId = option.id;
      button.addEventListener("click", event => {
        event.preventDefault(); event.stopPropagation(); selected.set(modifier.id, option.id);
        setOpen(false);
        toggle.focus();
        changed(); refresh();
      });
      row.append(button); list.append(row);
      options.push({row, label: button.textContent.toLocaleLowerCase()});
    }
  }
  search.addEventListener("input", () => {
    const query = search.value.trim().toLocaleLowerCase();
    let hasMatches = false;
    for (const {group, options, name} of groups) {
      const matchesName = name.includes(query);
      let hasVisibleOptions = false;
      for (const {row, label} of options) {
        row.hidden = !(matchesName || label.includes(query));
        hasVisibleOptions ||= !row.hidden;
      }
      group.hidden = !hasVisibleOptions;
      hasMatches ||= hasVisibleOptions;
    }
    empty.hidden = hasMatches;
  });
  toggle.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    setOpen(dropdown.hidden);
    if (!dropdown.hidden) search.focus();
  });
  list.append(empty);
  dropdown.append(search, list); panel.append(toggle, dropdown, chips, total); refresh();
  panel.updateTotal = cost => {total.textContent = noPowerPoints ? `Casting penalty: ${castingPenalty(power,cost)} · Total cost: ${cost} PP` : `Total cost: ${cost} PP`;};
  return panel;
}

function updateNativeCast(app) {
  const power = app.ctx.item;
  const cast = rollCast(app.ctx.roll);
  const selected = app.sbsPowerChoices;
  const available = app.sbpAvailableModifiers;
  const choices = resolveChoices(available, selected);
  const cost = app.sbsBasePowerCost + totalCost(choices);
  const total = Math.max(0, cost);
  const modifiers = app.modifiers;
  const index = modifiers.findIndex(mod => mod.sbsPowerBreakdown);
  if (index >= 0) {
    const penalty = modifiers[index];
    penalty.value = castingPenalty(power,total);
    penalty.sbsPowerBreakdown = castingBreakdown(power, choices, cost);
    let prep = modifiers.find(mod => mod.sbpPreparation);
    if (!prep) {
      prep = {label: sbsI18n("swade-better-powers.UI.PowerPreparation_956c4a395e"), value: 2, ignore: true, sbpPreparation: true};
      modifiers.splice(index, 0, prep);
    }
    prep.value = preparation(app.ctx.actor, power, cast.trappings?.power);
    if (!prep.value) prep.ignore = true;
    effectsAPI()?.setPowerPreparation?.(app.ctx.roll, !prep.ignore);
  }
  updateCast(cast, power, selected, modifiers.some(mod => mod.sbpPreparation && !mod.ignore), null, available);
  app.sbsCastingTotal = total;
  Hooks.callAll("swadeBetterPowersPrepareCast", app, cast);
}

export function installCastingModifiers(wrapMethod) {
  installCastingChat();
  const RollDialog = game.swade.RollDialog;
  wrapMethod(RollDialog.prototype, "_prepareContext", async function (original, ...args) {
    if (this.ctx.item?.type === "power" && rollCast(this.ctx.roll)) {
      this.sbpAvailableModifiers = getModifiers(this.ctx.item);
      if (this.sbpAvailableModifiers.length) this.sbsPowerChoices ??= new Map();
      this.sbsBasePowerCost ??= this.ctx.roll.options.sbsPowerCost ?? this.ctx.item.system.ppModifiers.cost;
      updateNativeCast(this);
    }
    return original(...args);
  });
  Hooks.on("renderApplicationV2", (app, root) => {
    if (!(app instanceof RollDialog)) return;
    const cast = rollCast(app.ctx.roll);
    if (cast && app.ctx.item?.type === "power") renderCastTrappings(app, root, cast, () => updateNativeCast(app));
    const prepIndex = app.modifiers.findIndex(mod => mod.sbpPreparation);
    const prep = root.querySelector(`input[data-index="${prepIndex}"]`);
    if (prep && prepIndex >= 0) {
      prep.setAttribute("aria-label", sbsI18n("swade-better-powers.UI.PowerPreparation_956c4a395e"));
      prep.disabled = !app.modifiers[prepIndex].value;
    }
    if (!app.sbsPowerChoices || root.querySelector(".sbs-casting-modifiers")) return;
    const panel = buildChooser(app.ctx.item, app.sbpAvailableModifiers, app.sbsPowerChoices, () => {
      updateNativeCast(app);
      void app.render();
    });
    panel.updateTotal(app.sbsCastingTotal);
    root.querySelector(".presets")?.after(panel);
  });
}

export async function installToolsCastingModifiers(wrapMethod) {
  if (game.modules.get("swade-better-combat")?.active || !game.modules.get("swade-tools")?.active) return;
  const [{default: ItemDialog}] = await importSwadeTools("scripts/class/ItemDialog.js");
  let openingItem;
  const dialogs = new WeakMap();
  wrapMethod(ItemDialog.prototype, "showDialog", function (original, ...args) {
    const prior = openingItem; openingItem = this.item;
    try {return original(...args);} finally {openingItem = prior;}
  });
  wrapMethod(foundry.appv1.api.Dialog.prototype, "_render", function (original, ...args) {
    if (openingItem?.type === "power") dialogs.set(this, openingItem);
    return original(...args);
  });
  Hooks.on("renderDialog", (app, html) => {
    const power = dialogs.get(app);
    const root = html[0] ?? html;
    const anchor = root.querySelector("#mod")?.closest(".swadetools-mod-add");
    if (!power || !anchor || root.querySelector(".sbp-cast-trappings")) return;
    const trappings = createCastTrappingFields(power, () => root.sbpTrappings, changes => { root.sbpTrappings = changes; });
    trappings.classList.add("roll-dialog");
    anchor.after(trappings);
    if (noPP(power) && !root.querySelector(".sbp-tools-preparation")) {
      const row = document.createElement("label");
      row.className = "swadetools-mod-add sbp-tools-preparation";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.disabled = !preparation(power.actor, power);
      row.append(sbsI18n("swade-better-powers.UI.PowerPreparation_ecb9a8788b"), input);
      anchor.before(row);
    }
    const available = getModifiers(power);
    if (!available.length) return;
    const selected = new Map(); root.sbsPowerChoices = selected;
    const panel = buildChooser(power, available, selected, () => {
      const extra = Number(root.querySelector("#extrapp")?.value) || 0;
      const total = Math.max(0, power.system.ppModifiers.cost + extra + totalCost(resolveChoices(available, selected)));
      panel.updateTotal(total);
      const counter = root.querySelector(".swadetools-powercost"); if (counter) counter.textContent = total;
    });
    panel.classList.add("roll-dialog");
    panel.sbsPowerChoices = selected;
    (root.querySelector(".swadetools-power-modifiers") ?? root.querySelector("#mod").closest(".swadetools-mod-add")).after(panel);
    panel.updateTotal(power.system.ppModifiers.cost);
  });
  wrapMethod(ItemDialog.prototype, "processItemFormDialog", async function (original, html, charRoll, actionType) {
    const root = html[0] ?? html;
    const selected = root.sbsPowerChoices ?? root.querySelector(".sbs-casting-modifiers")?.sbsPowerChoices;
    if (this.item.type === "power" && !["damage", "resist"].includes(actionType)) {
      charRoll.sbpPrepared = root.querySelector(".sbp-tools-preparation input")?.checked;
      charRoll.sbpChoices = selected;
      charRoll.sbpForm = root;
      charRoll.sbpTrappings = root.sbpTrappings;
    }
    const result = await original(html, charRoll, actionType);
    if (["damage", "resist"].includes(actionType) || !selected) return result;
    const choices = selectedChoices(this.item, selected);
    const cost = (charRoll.sbsPowerCost ?? this.item.system.ppModifiers.cost) + totalCost(choices);
    charRoll.useShots(Math.max(0, cost));
    charRoll.sbsPowerBreakdown = castingBreakdown(this.item, choices, cost);
    return result;
  });
}
