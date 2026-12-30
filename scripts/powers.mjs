import {t as sbsI18n} from "./i18n.mjs";
import {readPowerFlag, MODULE_ID, LEGACY_ID, normalizeName, powerData, report} from "./constants.mjs";
import {powerArcane, spellcastingEntries} from "./powers-data.mjs";
import {saveEntry, removeEntry, queueActor, ensureArcaneBackground, initializeBackgrounds} from "./spellcasting.mjs";
import {PowerPicker, addPowerToEntry, applyEntry} from "./power-picker.mjs";
import {descriptionWithModifiers, enableLibraryDrop, powerModifierSummary, renderPowerModifiers, renderModifierDescription, installModifierDescriptionHook, syncModifierEffects} from "./power-modifiers.mjs";
import {installCastingModifiers, installToolsCastingModifiers} from "./casting-modifiers.mjs";
import {noPP, installPowerRules, installToolsPowerRules} from "./power-rules.mjs";
import {initializeTemplateModifiers} from "./template-modifiers.mjs";
import {openPowerTimers} from "./power-timers.mjs";
import {refreshPowerPoints, renderRecoveryAdjustment, usesRestRecovery} from "./power-recovery.mjs";

export function openPowers(actor, entry = spellcastingEntries(actor)[0]) {
  const browse = game.modules.get(LEGACY_ID)?.api?.openItemBrowser;
  if (!browse) return new PowerPicker({actor, entry}).render({force: true});
  return browse(actor, "power", {
    title: `${sbsI18n("swade-better-powers.UI.AddPower_47801ca8b2")} · ${entry.name}`,
    onSelect: item => addPowerToEntry(actor, entry.id, powerData(item), {renderSheet: false}),
    onCreate: () => addPowerToEntry(actor, entry.id,
      {name: game.i18n.localize("TYPES.Item.power"), type: "power"}, {renderSheet: true})
  });
}
const dropEntries = new WeakMap();

function dropEntry(sheet, event) {
  const target = event.target instanceof Element ? event.target : null;
  const direct = target?.closest("[data-sbs-entry]");
  if (direct && sheet.element.contains(direct)) return spellcastingEntries(sheet.actor).find(entry => entry.id === direct.dataset.sbsEntry);
  const tab = sheet.element.querySelector(".sbs-powers.active");
  if (!tab) return null;
  const {clientX: x, clientY: y} = event;
  const bounds = tab.getBoundingClientRect();
  if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
  const sections = [...tab.querySelectorAll("[data-sbs-entry]")];
  const section = sections.filter(element => element.getBoundingClientRect().top <= y).at(-1);
  return section ? spellcastingEntries(sheet.actor).find(entry => entry.id === section.dataset.sbsEntry) : null;
}

async function editEntry(actor, entry) {
  const {DialogV2} = foundry.applications.api;
  const content = document.createElement("div");
  content.className = "standard-form sbs-entry-settings";
  const name = document.createElement("input"); name.type = "text"; name.name = "entryName"; name.value = entry.name;
  name.setAttribute("value", entry.name);
  name.id = `sbs-entry-name-${foundry.utils.randomID()}`;
  const nameLabel = document.createElement("label"); nameLabel.textContent = sbsI18n("swade-better-powers.UI.Name_dcd1d5223f"); nameLabel.htmlFor = name.id;
  const nameRow = document.createElement("div"); nameRow.className = "sbs-entry-field form-fields";
  nameRow.append(name);
  if (spellcastingEntries(actor).length > 1) {
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "sbs-entry-remove";
    remove.innerHTML = `<i class="fa-solid fa-trash" inert></i>`;
    remove.title = sbsI18n("swade-better-powers.UI.Removespellcastingentry_dae23f6499"); remove.setAttribute("aria-label", remove.title);
    nameRow.append(remove);
  }
  const nameField = document.createElement("div"); nameField.className = "sbs-entry-name";
  nameField.append(nameLabel, nameRow);
  const traitInput = document.createElement("input"); traitInput.type = "text"; traitInput.name = "entryTrait"; traitInput.value = entry.trait ?? "";
  traitInput.setAttribute("value", entry.trait ?? "");
  const traitLabel = document.createElement("label"); traitLabel.textContent = sbsI18n("swade-better-powers.UI.Castingtrait_452e2719b0");
  const row = document.createElement("div"); row.className = "sbs-entry-field form-fields";
  const choose = document.createElement("button"); choose.type = "button"; choose.innerHTML = `<i class="fa-solid fa-list" inert></i>`; choose.title = sbsI18n("swade-better-powers.UI.Chooseatrait_0650f3338f");
  choose.className = "sbs-entry-trait-picker";
  choose.setAttribute("aria-label", sbsI18n("swade-better-powers.UI.Chooseatrait_0650f3338f"));
  row.append(traitInput, choose); traitLabel.append(row);
  content.append(nameField, traitLabel);
  const shell = document.createElement("div");
  shell.append(content);
  const dialog = new DialogV2({classes: ["sbp-dialog"], window: {title: sbsI18n("swade-better-powers.UI.Spellcastingentry_6b0027c406")}, position: {width: 440}, content: shell,
    buttons: [{action: "save", label: sbsI18n("swade-better-powers.UI.Save_1509f561f2"), default: true, callback: async (_event, button) => {
      const form = button.form;
      await saveEntry(actor, entry, {name: form.querySelector('[name="entryName"]').value, trait: form.querySelector('[name="entryTrait"]').value.trim()});
    }}]});
  await dialog.render({force: true});
  // DialogV2 stringifies its supplied content; bind to the actual rendered elements.
  dialog.element.querySelector(".sbs-entry-remove")?.addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    const prompt = document.createElement("p");
    prompt.textContent = sbsI18n("swade-better-powers.UI.RemoveAnypowersassignedtothis_6beab3146d", {p0: (entry.name)});
    try {
      const confirmed = await DialogV2.confirm({classes: ["sbp-dialog"], window: {title: sbsI18n("swade-better-powers.UI.Removespellcastingentry_dae23f6499")}, content: prompt.outerHTML,
        yes: {label: sbsI18n("swade-better-powers.UI.Remove_c3812fc4ac"), default: false}, no: {label: sbsI18n("swade-better-powers.UI.Cancel_19766ed6cc"), default: true}, rejectClose: false});
      if (confirmed) {
        await removeEntry(actor, entry.id);
        await dialog.close();
      }
    } catch (error) { report(error); }
    finally { button.disabled = false; }
  });
  dialog.element.querySelector(".sbs-entry-trait-picker").addEventListener("click", event => {
    event.preventDefault();
    const input = dialog.element.querySelector('[name="entryTrait"]');
    const onSelect = value => {
      if (!input.isConnected) throw new Error(sbsI18n("swade-better-powers.UI.Thespellcastingsettingswindowwasclosed_7baad5b2fb"));
      input.value = value;
      input.dispatchEvent(new Event("change", {bubbles: true}));
    };
    const picker = game.modules.get(LEGACY_ID)?.api?.openTraitPicker;
    if (picker) void picker(onSelect, {title: sbsI18n("swade-better-powers.UI.Chooseacastingtrait_10237137f8"), classes: ["sbp-dialog"]}).catch(report);
    else void pickCastingTrait(actor).then(value => { if (value) onSelect(value); }).catch(report);
  });
}

function pickCastingTrait(actor) {
  const select = document.createElement("select");
  const attributes = document.createElement("optgroup");
  attributes.label = sbsI18n("swade-better-powers.UI.Attributes_4b0ed88f7d");
  for (const [id, attr] of Object.entries(CONFIG.SWADE.attributes)) attributes.append(new Option(game.i18n.localize(attr.long), id));
  const skills = document.createElement("optgroup");
  skills.label = sbsI18n("swade-better-powers.UI.Skills_66d0f523a3");
  for (const name of [...new Set(actor.itemTypes.skill.map(skill => skill.name))].sort()) skills.append(new Option(name));
  select.name = "trait";
  select.append(attributes, skills);
  return foundry.applications.api.DialogV2.prompt({classes: ["sbp-dialog"], window: {title: sbsI18n("swade-better-powers.UI.Chooseacastingtrait_10237137f8")}, content: select.outerHTML,
    ok: {label: sbsI18n("swade-better-powers.UI.Choose_c7f937836f"), callback: (_event, button) => button.form.elements.trait.value}, rejectClose: false});
}

function actorEntries(actor) {
  const powersByArcane = new Map();
  for (const power of actor.itemTypes.power) {
    const arcane = normalizeName(powerArcane(power));
    if (!powersByArcane.has(arcane)) powersByArcane.set(arcane, []);
    powersByArcane.get(arcane).push(power);
  }
  const worldNoPP = game.settings.get("swade", "noPowerPoints");
  return spellcastingEntries(actor).map(entry => {
    const powers = powersByArcane.get(normalizeName(entry.arcane)) ?? [];
    return {...entry, noPP: entry.noPowerPoints ?? worldNoPP,
      value: actor.system.powerPoints[entry.arcane]?.value ?? 0, max: actor.system.powerPoints[entry.arcane]?.max ?? 0,
      powers: powers.sort((a,b) => a.sort - b.sort).map(power => ({
        id: power.id, uuid: power.uuid, name: power.name, img: power.img, system: power.system,
        cost: Math.max(0, power.system.ppModifiers.cost), maintained: readPowerFlag(power, "maintained"),
        extraActions: Object.entries(power.system.actions.additional).map(([id, action]) => ({id, name: action.name, type: action.type})),
        templates: Object.entries(power.system.templates ?? {}).filter(([, enabled]) => enabled).map(([key]) => ({key, label: CONFIG.SWADE.templates?.[key] ?? key}))
      }))};
  });
}

async function loadPowerDescription(actor, details) {
  if (!details.open || !details.matches(".sbs-power > details") || details.dataset.sbpDescriptionLoaded) return;
  const item = actor.items.get(details.parentElement.dataset.itemId);
  if (!item) return;
  const field = details.querySelector(".sbs-power-description");
  details.dataset.sbpDescriptionLoaded = "true";
  try {
    const [description, summary] = await Promise.all([
      foundry.applications.ux.TextEditor.implementation.enrichHTML(descriptionWithModifiers(item.system.description, []), {relativeTo: item, secrets: actor.isOwner}),
      powerModifierSummary(item, true)
    ]);
    if (!details.isConnected) return;
    field.innerHTML = description;
    if (summary) field.insertAdjacentHTML("afterend", summary);
  } catch (error) {
    delete details.dataset.sbpDescriptionLoaded;
    throw error;
  }
}

async function castPower(actor, power, action, card, event) {
  const extra = power.system.actions.additional[action];
  if (action === "damage" || extra?.type === "damage") {
    const mods = [];
    if (power.system.actions.dmgMod) mods.push({label: power.name, value: power.system.actions.dmgMod});
    if (extra?.modifier) mods.push({label: extra.name, value: extra.modifier});
    const roll = await power.rollDamage({additionalMods: mods, dmgOverride: extra?.override, ap: extra?.ap,
      isHeavyWeapon: extra?.isHeavyWeapon, flavour: extra?.name, sbsTargetingAction: action});
    if (roll) Hooks.callAll("swadeAction", actor, power, action, roll, game.user.id);
    return roll;
  }
  if (extra?.type === "macro") {
    const macro = extra.uuid ? await foundry.utils.fromUuid(extra.uuid) : null;
    const token = extra.macroActor === "target" ? game.user.targets.first() : undefined;
    if (extra.macroActor === "target" && !token?.actor) throw new Error(sbsI18n("swade-better-powers.UI.Selectatargetforthismacro_02cd51ff80"));
    return macro?.execute({item: power, actor: extra.macroActor === "self" ? actor : token?.actor, token, event});
  }
  if (extra?.type === "resist") {
    if (canvas.tokens.controlled.length !== 1) throw new Error(sbsI18n("swade-better-powers.UI.Selectonetokentomakea_cad89e8401"));
    actor = canvas.tokens.controlled[0].actor;
  }
  if (action !== "formula" && !["trait", "resist"].includes(extra?.type)) return power.show();
  const trait = extra?.override || power.system.actions.trait;
  const input = card.querySelector(".pp-adjust")?.valueAsNumber;
  const cost = Math.max(0, Number.isFinite(input) ? input : power.system.ppModifiers.cost);
  if (extra?.type !== "resist" && !power.canExpendResources(cost)) return ui.notifications.warn(sbsI18n("swade-better-powers.UI.NotenoughPowerPoints_1986cc0f6c"));
  const options = {item: power, sbsPowerCost: cost, sbsResistance: extra?.type === "resist", sbsTargetingAction: action,
    additionalMods: [...power.traitModifiers], rof: extra?.dice ?? 1};
  if (extra?.modifier) options.additionalMods.push({label: extra.name, value: extra.modifier});
  const attribute = Object.keys(CONFIG.SWADE.attributes).includes(trait) ? trait : null;
  const skill = actor.itemTypes.skill.find(skill => normalizeName(skill.name) === normalizeName(trait) || skill.system.swid === trait);
  const roll = attribute ? await actor.rollAttribute(attribute, options) : await actor.rollSkill(skill?.id, options);
  if (roll) Hooks.callAll("swadeAction", actor, power, action, roll, game.user.id);
  return roll;
}

export function installPowers(wrapMethod) {
  installPowerRules(wrapMethod);
  installModifierDescriptionHook();
  installCastingModifiers(wrapMethod);
  const itemSheet = game.swade.sheets.SwadeItemSheetV2.prototype;
  wrapMethod(itemSheet, "_getTabs", function (original, ...args) {
    const tabs = original(...args);
    if (this.document.type !== "power") return tabs;
    const result = {};
    for (const [key, tab] of Object.entries(tabs)) {
      result[key] = tab;
      if (key === "properties") {
        const active = this.tabGroups.main === "modifiers";
        result.modifiers = {id: "modifiers", group: "main", label: sbsI18n("swade-better-powers.UI.ModRaise_0d8044b793"), cssClass: active ? "item active" : "item", tabCssClass: `tab scrollable ${active ? "active" : ""}`, active};
      }
    }
    return result;
  });
  wrapMethod(itemSheet, "_renderHTML", async function (original, ...args) {
    const parts = await original(...args);
    await renderModifierDescription(this.document, parts);
    return parts;
  });
  wrapMethod(itemSheet, "_processFormData", function (original, event, form, formData) {
    for (const key of Object.keys(formData.object)) if (key.startsWith("sbs-modifier-")) delete formData.object[key];
    return original(event, form, formData);
  });
  for (const Sheet of [game.swade.sheets.CharacterSheet, game.swade.sheets.SwadeNPCSheet]) {
    wrapMethod(Sheet.prototype, "_prepareContext", async function (original, ...args) {
      const context = await original(...args);
      context.sbsEntries = actorEntries(this.actor);
      context.sbpRestRecovery = usesRestRecovery();
      return context;
    });
    // Both SWADE actor sheets include Powers inside the main "sheet" part.
    // Replace that nested tab before sheet listeners and scroll handling are attached.
    wrapMethod(Sheet.prototype, "_renderHTML", async function (original, context, options) {
      const rendered = await original(context, options);
      const nativeTab = rendered.sheet?.querySelector('section[data-tab="powers"][data-group="primary"]');
      if (!nativeTab || !context.tabs.powers) return rendered;
      const html = await foundry.applications.handlebars.renderTemplate(`modules/${MODULE_ID}/templates/powers.hbs`, {
        ...context, tab: context.tabs.powers
      });
      const template = document.createElement("template");
      template.innerHTML = html.trim();
      nativeTab.replaceWith(template.content.firstElementChild);
      return rendered;
    });
    wrapMethod(Sheet.prototype, "_onDrop", function (original, event) {
      // Capture the destination before other asynchronous drop hooks can re-render the sheet.
      const entry = dropEntry(this, event);
      if (entry) dropEntries.set(event, {...entry});
      return original(event);
    });
    wrapMethod(Sheet.prototype, "_onDropItem", async function (original, event, data) {
      const entry = dropEntries.get(event) ?? dropEntry(this, event);
      if (!entry) return original(event, data);
      const item = await CONFIG.Item.documentClass.fromDropData(data);
      if (item?.type !== "power") return original(event, data);
      return queueActor(this.actor, async () => {
        if (!this.actor.isOwner) return false;
        const current = spellcastingEntries(this.actor).find(candidate => candidate.id === entry.id);
        if (!current) return false;
        const power = applyEntry(item.toObject(), current);
        if (item.actor?.uuid === this.actor.uuid) return item.update({"system.arcane": power.system.arcane, "system.actions.trait": power.system.actions.trait});
        delete power._id;
        return this._onDropItemCreate(power);
      });
    });
  }
  Hooks.on("renderApplicationV2", (app, root) => {
    renderRecoveryAdjustment(app, root);
    if (app.document?.type === "power") {
      enableLibraryDrop(app, root);
      void renderPowerModifiers(app, root).catch(report);
    }
    const actor = app.actor;
    if (!["character", "npc"].includes(actor?.type)) return;
    const powersTab = root.querySelector(".sbs-powers");
    if (powersTab) {
      if (!powersTab.dataset.sbpDescriptionListener) {
        powersTab.dataset.sbpDescriptionListener = "true";
        powersTab.addEventListener("toggle", event => {
          if (event.target instanceof HTMLDetailsElement) void loadPowerDescription(app.actor, event.target).catch(report);
        }, {capture: true});
      }
      for (const details of powersTab.querySelectorAll(".sbs-power > details[open]")) void loadPowerDescription(actor, details).catch(report);
    }
    if (!app.isEditable || root.dataset.sbsPowersListener) return;
    root.dataset.sbsPowersListener = "true";
    root.addEventListener("keydown", event => {
      if (["Enter", " "].includes(event.key) && event.target.matches('a[role="button"][data-sbs-power-action]')) {
        event.preventDefault(); event.target.click();
      }
    });
    root.addEventListener("change", event => {
      const input = event.target;
      if (!input.matches(".sbs-no-pp, .sbs-maintained")) return;
      event.stopImmediatePropagation();
      if (input.matches(".sbs-no-pp")) {
        const entry = spellcastingEntries(actor).find(e => e.id === input.closest("[data-sbs-entry]").dataset.sbsEntry);
        void saveEntry(actor, entry, {noPowerPoints: input.checked}).catch(report);
      } else {
        const power = actor.items.get(input.closest("[data-item-id]").dataset.itemId);
        void power.setFlag(MODULE_ID, "maintained", input.checked).catch(report);
      }
    }, {capture: true});
    root.addEventListener("click", event => {
      const button = event.target.closest('[data-sbs-power-action], [data-action="createDocument"][data-type="power"]');
      if (!button) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const action = button.dataset.sbsPowerAction ?? "add";
      let entry;
      if (["add", "settings"].includes(action)) {
        const entries = spellcastingEntries(actor);
        entry = entries.find(e => e.id === button.closest("[data-sbs-entry]")?.dataset.sbsEntry) ?? entries[0];
      }
      const power = actor.items.get(button.closest("[data-item-id]")?.dataset.itemId);
      const run = async () => {
        if (action === "add") return openPowers(actor, entry);
        if (action === "timers") return openPowerTimers(actor);
        if (action === "settings") return editEntry(actor, entry);
        if (action === "refresh") {
          if (button.getAttribute("aria-busy") === "true") return;
          button.setAttribute("aria-busy", "true");
          try { return await refreshPowerPoints(actor, button.closest("[data-sbs-entry]").dataset.sbsEntry); }
          finally { button.removeAttribute("aria-busy"); }
        }
        if (action === "edit") return power.sheet.render({force: true});
        if (action === "favorite") return power.update({"system.favorite": !power.system.favorite});
        if (action === "template") return game.swade.util.createRegionFromPreset(button.dataset.template, power);
        if (action === "pp-plus" || action === "pp-minus") {
          if (noPP(power)) return;
          const cost = button.closest(".sbs-power-card").querySelector(".pp-adjust").valueAsNumber;
          if (!Number.isFinite(cost) || cost < 0) throw new Error(sbsI18n("swade-better-powers.UI.EnteranonnegativePowerPointcost_6973aff5d2"));
          const key = `system.powerPoints.${powerArcane(power)}.value`;
          return actor.update({[key]: Math.max(0, foundry.utils.getProperty(actor, key) + (action === "pp-plus" ? cost : -cost))});
        }
        if (button.disabled) return;
        button.disabled = true;
        try { return await castPower(actor, power, action, button.closest(".sbs-power-card"), event); }
        finally { if (button.isConnected) button.disabled = false; }
      };
      void run().catch(report);
    }, {capture: true});
  });
  Hooks.on("createItem", (item, _options, userId) => {
    if (userId !== game.user.id) return;
    void ensureArcaneBackground(item).catch(report);
    if (item.type === "power" && item.isOwner) void syncModifierEffects(item).catch(report);
  });
  Hooks.on("updateItem", (item, changed, _options, userId) => {
    if (userId === game.user.id && (changed["system.isArcaneBackground"] || changed.system?.isArcaneBackground)) void ensureArcaneBackground(item).catch(report);
  });
  Hooks.on("createActor", (actor, _options, userId) => {
    if (userId === game.user.id) for (const edge of actor.itemTypes.edge ?? []) void ensureArcaneBackground(edge).catch(report);
  });
}

export async function readyPowers(wrapMethod) {
  for (const install of [installToolsPowerRules, installToolsCastingModifiers]) {
    try { await install(wrapMethod); }
    catch (error) { report(error); }
  }
  await initializeBackgrounds();
  for (const actor of game.actors) if (actor.isOwner) for (const power of actor.itemTypes.power ?? []) await syncModifierEffects(power);
  for (const power of game.items) if (power.type === "power" && power.isOwner) await syncModifierEffects(power);
  await initializeTemplateModifiers();
}
