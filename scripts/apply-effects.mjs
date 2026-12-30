import {t as sbsI18n} from "./i18n.mjs";
import {EFFECTS_ID, MODULE_ID, report} from "./constants.mjs";
import {castEffectTargetUuids} from "./effect-targets.mjs";
import {escapeHTML as E, getModifiers, getPowerRaises} from "./powers-data.mjs";
import {insertTrappingSets} from "./trappings.mjs";
import {EFFECT_MODES, isChatEffect} from "./behavior-data.mjs";
import {castSuccesses, getCast, powerDuration, protectedCastSuccesses} from "./cast-results.mjs";
import {modifierOptionPatch, promptCastOptions} from "./cast-options.mjs";
import {noPP} from "./powers-data.mjs";
import {trackPowerDuration} from "./maintenance.mjs";
import {durationRates, resolvePowerDuration} from "./durations.mjs";
import {effectBehaviorSources, effectReference, pickEffect, prepareEffectSources} from "./effect-sources.mjs";
import {arcaneProtectionSource, coreArcaneProtection} from "./core-power-effects.mjs";
import {openNativeSmite, smiteDefaults} from "./smite-macro.mjs";

const FLAG = "applyEffects";
const QUERY = `${MODULE_ID}.applyCastEffect`;
const TEMPLATE = `modules/${MODULE_ID}/templates/apply-effects.hbs`;
const OPTIONS_TEMPLATE = `modules/${MODULE_ID}/templates/effect-cast-options.hbs`;
async function effectPreview(reference) {
  if (reference.startsWith("status:")) {
    const status = CONFIG.statusEffects.find(status => status.id === reference.slice(7));
    return {name: game.i18n.localize(status?.name ?? status?.label ?? reference), img: status?.img ?? status?.icon};
  }
  const effect = await foundry.utils.fromUuid(reference).catch(() => null);
  return {name: effect?.name ?? sbsI18n("swade-better-powers.UI.Missingeffect_786c40e6d2"), img: effect?.img};
}

const effectReferences = value => (Array.isArray(value) ? value : [value]).filter(reference => typeof reference === "string" && reference);
const referenceSources = references => references.map(reference => ({reference}));

function linkedEffects(changes = []) {
  return changes.filter(change => change.enabled && isChatEffect(change)).flatMap(({system}) => {
    const sources = effectBehaviorSources(system);
    return sources.length ? [{sources, mode: system.mode}] : [];
  });
}

function effectConfig(item) {
  const config = item.getFlag(MODULE_ID, FLAG) ?? {};
  const base = effectReferences(config.base);
  const raised = effectReferences(config.raised);
  const raises = getPowerRaises(item).map(({level, changes}) => ({level, effects: linkedEffects(changes)}))
    .filter(raise => raise.effects.length);
  const builtIn = !base.length && !raised.length && !raises.length;
  const coreProtection = builtIn && coreArcaneProtection(item) ? item : null;
  const fantasy = builtIn && !coreProtection
    ? game.modules.get("swade-better-setting")?.api?.fantasyPower?.(item) : null;
  return {
    base, raised, raises, coreProtection, fantasy, smiteItem: fantasy?.key === "smite" ? item : undefined,
    raiseLevels: [...new Set([...(raised.length || coreProtection || fantasy?.hasRaise ? [1] : []), ...raises.map(raise => raise.level)])].sort((a, b) => a - b),
    raisedMode: config.modes?.raised ?? "replace", modes: EFFECT_MODES,
    modifiers: getModifiers(item).map(modifier => ({
      id: modifier.id, name: modifier.name, options: modifier.options.map(option => {
        const slot = `modifiers.${modifier.id}.${option.id}`;
        const references = effectReferences(config.modifiers?.[modifier.id]?.[option.id]);
        const linked = linkedEffects(option.changes);
        const savedMode = config.modes?.modifiers?.[modifier.id]?.[option.id];
        const modeOptions = linked.length ? {inherit: sbsI18n("swade-better-powers.UI.UseModRaisesettings_3f26a743ee"), ...EFFECT_MODES} : EFFECT_MODES;
        const modeSelection = Object.hasOwn(modeOptions, savedMode) ? savedMode : Object.keys(modeOptions)[0];
        const inheritedMode = linked.some(effect => effect.mode === "replace") ? "replace" : "add";
        return {id: option.id, name: option.label || modifier.name, label: option.label, cost: option.cost, slot, references, linked,
          hasEffects: references.length > 0 || linked.length > 0,
          mode: modeSelection === "inherit" ? inheritedMode : modeSelection, modeSelection, modeOptions};
      })
    }))
  };
}

function combatModifiers(item) {
  return item?.type === "power" ? effectConfig(item).modifiers.flatMap(modifier => modifier.options.filter(option => option.hasEffects)
    .map(option => ({key: `${modifier.id}:${option.id}`, label: modifier.name === option.name ? option.name : `${modifier.name} · ${option.name}`, option}))) : [];
}

export function combatModifierOptions(item) {
  return combatModifiers(item).map(({key, label}) => ({key, label}));
}

export async function prepareCombatModifierEffects(item, key, user) {
  const option = combatModifiers(item).find(entry => entry.key === key)?.option;
  if (!option || !item.testUserPermission(user, "LIMITED")) return [];
  const sources = new Map(referenceSources(option.references).map(source => [source.reference, source]));
  for (const source of option.linked.flatMap(entry => entry.sources)) sources.set(source.reference ?? source, source);
  return prepareEffectSources([...sources.values()], {item, user});
}

function castChoices(message, cast, config) {
  const earnedRaises = castSuccesses(message, cast) - 1;
  const earned = config.raiseLevels.findLast(level => level <= earnedRaises) ?? 0;
  const saved = message.getFlag(MODULE_ID, "effectChoices");
  if (saved?.messageId === message.id) {
    return {...saved, raise: saved.raise ?? (saved.raised ? earned || config.raiseLevels[0] || 0 : 0)};
  }
  return {raise: earned, modifierOptions: cast.modifierOptions ?? {}};
}

function chosenEffects(config, choices, target) {
  const selectedRaise = choices.raise ?? (choices.raised ? 1 : 0);
  const raised = selectedRaise > 0 ? config.raised : [];
  const linkedRaise = config.raises.findLast(raise => raise.level <= selectedRaise)?.effects ?? [];
  const replaceBase = (raised.length && config.raisedMode === "replace") || linkedRaise.some(effect => effect.mode === "replace");
  const modifiers = config.modifiers.flatMap(modifier => modifier.options.filter(option =>
    option.hasEffects && option.id === choices.modifierOptions?.[modifier.id]));
  const primary = modifiers.some(option => option.mode === "replace") ? [] : [
    ...referenceSources(replaceBase ? [] : config.base), ...referenceSources(raised), ...linkedRaise.flatMap(effect => effect.sources),
    ...(config.coreProtection ? [arcaneProtectionSource(config.coreProtection, selectedRaise > 0, powerDuration(config.coreProtection))] : [])
  ];
  if (config.fantasy && !modifiers.some(option => option.mode === "replace")) {
    const {key} = config.fantasy;
    const option = choices.modifierOptions?.[`fc-${key}`] ?? (key === "deflection" ? "melee" : undefined);
    const effect = config.fantasy.effect({raised: selectedRaise > 0, option, target, subject: choices.subject, modifiers: choices.modifierOptions,
      smite: key === "smite" ? smiteDefaults(config.smiteItem, config.modifiers, {...choices, raise: selectedRaise}) : undefined});
    if (effect) primary.push(effect);
  }
  const sources = [...primary, ...modifiers.flatMap(option => [
    ...referenceSources(option.references), ...option.linked.flatMap(effect => effect.sources)
  ])];
  // Keep one copy of a reference. Prefer the behavior's custom duration when the reference is also in Properties.
  const unique = new Map();
  for (const source of sources) {
    const key = source.reference ?? source.key ?? source;
    if (!unique.has(key) || source.enable) unique.set(key, source);
  }
  return [...unique.values()];
}

const editorAccordions = new WeakMap();
const pendingEdits = new WeakMap();

async function saveEffectRow(item, row, next) {
  if (!row.isConnected) return;
  const slot = row.closest("[data-effect-slot]").dataset.effectSlot;
  const previous = row.dataset.reference;
  const save = (pendingEdits.get(item) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const config = item.getFlag(MODULE_ID, FLAG) ?? {};
    const references = effectReferences(foundry.utils.getProperty(config, slot));
    const index = references.indexOf(previous);
    if (references.includes(next) || (previous && index === -1)) return;
    if (!previous) references.push(next);
    else if (next) references[index] = next;
    else references.splice(index, 1);
    await item.setFlag(MODULE_ID, `${FLAG}.${slot}`, references);
  });
  pendingEdits.set(item, save);
  return save;
}

async function renderEffectEditor(app, root) {
  const item = app.document;
  if (item?.type !== "power" || item.documentName !== "Item" || !app.isEditable) return;
  const properties = root.querySelector('section[data-tab="properties"]');
  if (!properties || properties.querySelector(".sbp-apply-effects")) return;
  const anchor = properties.querySelector('[name="system.actions.dmgMod"]')?.closest(".form-group");
  const section = document.createElement("fieldset");
  section.className = "sbp-apply-effects";
  if (anchor) anchor.after(section);
  else properties.append(section);
  insertTrappingSets(item, section);
  const config = effectConfig(item);
  section.innerHTML = await foundry.applications.handlebars.renderTemplate(TEMPLATE, config);
  if (config.coreProtection) {
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = sbsI18n("swade-better-powers.UI.WardHint");
    section.querySelector("legend").after(hint);
  }
  if (item.actor?.isOwner && (config.coreProtection || config.fantasy || config.base.length || config.raiseLevels.length
    || config.modifiers.some(modifier => modifier.options.some(option => option.hasEffects)))) {
    const apply = document.createElement("button");
    apply.type = "button";
    apply.textContent = sbsI18n("swade-better-powers.UI.ApplyWithoutRoll");
    apply.addEventListener("click", async () => {
      apply.disabled = true;
      try { await applyWithoutRoll(item); }
      catch (error) { report(error); }
      finally { apply.disabled = false; }
    });
    section.querySelector("legend").after(apply);
  }
  section.addEventListener("change", event => {
    const mode = event.target.closest("[data-effect-mode]");
    if (!mode) return;
    event.stopPropagation();
    void item.setFlag(MODULE_ID, `${FLAG}.modes.${mode.dataset.effectMode}`, mode.value).catch(report);
  });
  const accordions = editorAccordions.get(app) ?? new Set();
  editorAccordions.set(app, accordions);
  for (const details of section.querySelectorAll("[data-effect-accordion]")) {
    const key = details.dataset.effectAccordion;
    details.open = accordions.has(key);
    details.addEventListener("toggle", () => { if (details.open) accordions.add(key); else accordions.delete(key); });
  }
  for (const row of section.querySelectorAll(".sbp-effect-slot")) {
    const reference = row.dataset.reference;
    if (reference) void effectPreview(reference).then(({name, img}) => {
      const field = row.querySelector(".sbp-effect-name");
      field.value = field.title = name;
      const icon = row.querySelector(".sbp-effect-icon img");
      icon.src = img || "icons/svg/aura.svg";
      icon.hidden = false;
    }).catch(report);
    row.querySelector(".sbp-pick-effect").addEventListener("click", async () => {
      try { const value = await pickEffect(); if (value) await saveEffectRow(item, row, value); }
      catch (error) { report(error); }
    });
    row.querySelector(".sbp-clear-effect")?.addEventListener("click", () => { void saveEffectRow(item, row, "").catch(report); });
    row.addEventListener("dragover", event => { event.preventDefault(); event.stopPropagation(); });
    row.addEventListener("drop", event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
      if (!["ActiveEffect", "Item"].includes(data.type) || !data.uuid) return;
      void foundry.utils.fromUuid(data.uuid).then(doc => {
        const reference = effectReference(doc);
        if (!reference) throw new Error(sbsI18n("swade-better-powers.UI.DropanActiveEffectoran_47fa50aa22"));
        return saveEffectRow(item, row, reference);
      }).catch(report);
    });
  }
}

function recoverable(actor, selected) {
  const allowed = ["shaken", "distracted", "vulnerable"];
  if (selected.modifierOptions?.stunned) allowed.push("stunned");
  return allowed.filter(id => actor.statuses?.has(id));
}

const nativeSmiteAvailable = (config, choices) => config.fantasy?.key === "smite" && !config.modifiers.some(modifier =>
  modifier.options.some(option => option.hasEffects && option.id === choices.modifierOptions?.[modifier.id]));

async function recipientChoices(config, selected, token) {
  const key = config.fantasy?.key;
  if (key === "smite" || key === "boostlower-trait") {
    const weapon = key === "smite";
    const entries = (token.actor.itemTypes?.[weapon ? "weapon" : "skill"] ?? [])
      .map(doc => [doc.id, doc.name]).sort((a, b) => a[1].localeCompare(b[1]));
    if (weapon && !entries.length) {
      ui.notifications.warn(sbsI18n("swade-better-powers.UI.NoWeapon"));
      return;
    }
    if (!weapon) {
      const attributes = {agility: "Agi", smarts: "Sma", spirit: "Spr", strength: "Str", vigor: "Vig"};
      entries.unshift(...Object.entries(attributes).map(([id, code]) => [id, game.i18n.localize(`SWADE.Attr${code}`)]));
    }
    const content = `<label>${E(sbsI18n(weapon ? "swade-better-powers.UI.SmiteWeapon" : "swade-better-powers.UI.AffectedTrait"))}
      <select name="subject">${entries.map(([id, name]) => `<option value="${E(id)}">${E(name)}</option>`).join("")}</select></label>`;
    const subject = await foundry.applications.api.DialogV2.prompt({window: {title: token.name}, classes: ["sbp-dialog"],
      content, rejectClose: false, ok: {label: sbsI18n("swade-better-powers.CastOptions.Apply"),
        callback: (_event, button) => button.form.elements.subject.value}});
    if (!subject) return;
    const next = config.fantasy.effect({raised: selected.raise > 0, option: selected.modifierOptions?.[`fc-${key}`],
      target: token.actor, subject, modifiers: selected.modifierOptions})?.data?.flags?.["swade-better-setting"]?.fantasyCompanion;
    const weaker = next && token.actor.effects?.some(entry => {
      const current = entry.flags?.["swade-better-setting"]?.fantasyCompanion;
      return entry.active && current?.key === key && current.subject === subject && current.lowering === next.lowering
        && (Math.abs(current.value ?? current.delta) > Math.abs(next.value ?? next.delta) || current.greater && !next.greater);
    });
    if (weaker && !await foundry.applications.api.DialogV2.confirm({window: {title: token.name}, rejectClose: false,
      content: `<p>${E(sbsI18n("swade-better-powers.UI.ReplaceStronger"))}</p>`})) return;
    return {...selected, subject};
  }
  if (config.fantasy?.key !== "relief" || selected.modifierOptions?.["fc-relief"] !== "recover") return selected;
  const available = recoverable(token.actor, selected);
  if (!available.length) {
    ui.notifications.warn(sbsI18n("swade-better-powers.UI.NoRecovery"));
    return;
  }
  const count = selected.raise > 0 ? 2 : 1;
  const content = `<div class="standard-form"><strong>${E(token.name)}</strong>
    <p>${E(sbsI18n("swade-better-powers.UI.RecoverCount", {count}))}</p>
    ${available.map((id, i) => {
      const status = CONFIG.statusEffects.find(s => s.id === id);
      return `<label><input type="checkbox" name="recover" value="${id}" ${i < count ? "checked" : ""}> ${E(game.i18n.localize(status?.name ?? status?.label ?? id))}</label>`;
    }).join("")}</div>`;
  const recover = await foundry.applications.api.DialogV2.prompt({window: {title: token.name}, classes: ["sbp-dialog"],
    content, rejectClose: false, ok: {label: sbsI18n("swade-better-powers.CastOptions.Apply"),
      callback: (_event, button) => new FormData(button.form).getAll("recover")}});
  if (recover?.length > count && !await foundry.applications.api.DialogV2.confirm({window: {title: token.name}, rejectClose: false,
    content: `<p>${E(sbsI18n("swade-better-powers.UI.RecoverExtra", {count}))}</p>`})) return;
  if (recover?.length) return {...selected, recover};
}

// The sheet action runs locally with the user's own permissions. No fabricated
// chat messages, PP expenditure, success triggers, or privileged socket calls.
export async function applyWithoutRoll(item) {
  const targets = [...new Map(Array.from(game.user.targets, token => [token.actor?.uuid, token.document])).values()];
  if (!item.actor?.isOwner || !targets.length || targets.some(token => !token.actor?.isOwner)) {
    return ui.notifications.warn(sbsI18n("swade-better-powers.UI.TargetOwned"));
  }
  const selected = await promptCastOptions(item, {}, targets.map(token => token.name).join(", "));
  if (!selected) return;
  const config = effectConfig(item);
  const cast = {id: foundry.utils.randomID(), actorUuid: item.actor.uuid, itemUuid: item.uuid, modifierOptions: selected.choices};
  for (const token of targets) {
    if (!token.actor?.isOwner || !item.actor.isOwner) continue;
    const choices = {raise: selected.raise, modifierOptions: selected.choices};
    if (nativeSmiteAvailable(config, choices) && await openNativeSmite({item, cast, token, choices})) continue;
    const options = await recipientChoices(config, choices, token);
    if (options) await applyToToken({item, token, config, cast, user: game.user, selected: options});
  }
}

export async function applyCastEffects({messageId, tokenUuid, choices, manual}, {user}) {
  const message = game.messages.get(messageId);
  const cast = message && getCast(message);
  if (!cast || (!user.isGM && (message.author.id !== user.id || message.blind))) throw new Error(sbsI18n("swade-better-powers.UI.Youcannotapplyeffectsfromthis_2fa62b5b03"));
  const [item, token] = await Promise.all([foundry.utils.fromUuid(cast.itemUuid), foundry.utils.fromUuid(tokenUuid)]);
  if (item?.type !== "power" || item.actor?.uuid !== cast.actorUuid || !item.actor.testUserPermission(user, "OWNER")) throw new Error(sbsI18n("swade-better-powers.UI.Youmustownthecaster_36633aaa51"));
  if (token?.documentName !== "Token" || !token.actor || (!user.isGM && token.parent.id !== user.viewedScene)
    || (token.hidden && !token.testUserPermission(user, "OWNER"))) throw new Error(sbsI18n("swade-better-powers.UI.Chooseavisibletoken_c9843ea508"));
  const scene = game.scenes.get(message.speaker?.scene) ?? canvas.scene;
  if (!castEffectTargetUuids(message, scene).includes(tokenUuid)) throw new Error(sbsI18n("swade-better-powers.UI.Thistokenwasnottargetedby_9ad1fe3e48"));
  const protectedSuccesses = protectedCastSuccesses(message, cast, token);
  const config = effectConfig(item);
  const successes = protectedSuccesses ?? castSuccesses(message, cast);
  const guard = {allowed:true};
  Hooks.callAll("swadeBetterPowersCheckEffectApplication", item, cast, successes, guard);
  if (!guard.allowed) throw new Error(guard.reason || sbsI18n("swade-better-powers.UI.Noeffectisconfiguredforthe_42ae681624"));
  // A roll suggests the initial choice. An explicit choice, including Normal,
  // survives a failed roll or a target's ward. Automatic triggers still use the roll.
  const saved = message.getFlag(MODULE_ID, "effectChoices");
  const selected = manual && choices ? choices : saved?.messageId === message.id ? castChoices(message, cast, config)
    : {...(choices ?? castChoices(message, cast, config))};
  if (!manual && saved?.messageId !== message.id && protectedSuccesses != null) {
    selected.raise = config.raiseLevels.findLast(level => level < successes) ?? 0;
  }
  return applyToToken({item, token, config, cast: {...cast, modifierOptions: selected.modifierOptions}, user,
    selected: {...selected, recover: choices?.recover, subject: choices?.subject}, message});
}

async function applyToToken({item, token, config, cast, user, selected, message}) {
  const sources = chosenEffects(config, selected, token.actor);
  if (!sources.length) throw new Error(sbsI18n("swade-better-powers.UI.Noeffectisconfiguredforthe_42ae681624"));
  const effects = await prepareEffectSources(sources.filter(source => !source.recover && source.key !== "stun"), {item, user});
  let changed = false;
  for (const source of sources) {
    if (source.recover && Array.isArray(selected.recover)) {
      for (const id of recoverable(token.actor, selected)) {
        if (!selected.recover.includes(id)) continue;
        await token.actor.toggleStatusEffect(id, {active: false});
        changed = true;
      }
    } else if (source.key === "stun") {
      await token.actor.toggleStatusEffect("stunned", {active: true});
      changed = true;
    }
  }
  if (!effects.length) return changed;
  const duration = message && (cast.noPP || noPP(item))
    ? resolvePowerDuration(cast.duration ?? powerDuration(item), cast.durationChanges, selected.raise ?? 0, durationRates()) : null;
  const timer = duration && await trackPowerDuration(message, {...cast, duration}, {restoreMissing: true, item});
  if (timer) {
    const {start, duration} = timer.toObject();
    for (const effect of effects) {
      const key = effect.flags?.["swade-better-setting"]?.fantasyCompanion?.key;
      if (sources.some(source => source.key === key && source.retainDuration)) continue;
      effect.flags ??= {};
      effect.flags[MODULE_ID] = {...effect.flags[MODULE_ID], powerTimer: timer.uuid};
      effect.start = {...start};
      effect.duration = {...duration, expired: false};
    }
  }
  const toCreate = [];
  for (const effect of effects) {
    Hooks.callAll("swadeBetterPowersPrepareAppliedEffect",item,cast,effect,{timer});
    const power = effect.flags?.[MODULE_ID];
    const fantasy = effect.flags?.["swade-better-setting"]?.fantasyCompanion;
    if (fantasy?.key) {
      fantasy.cast = cast.id;
      const previous = token.actor.effects.find(entry => {
        const marker = entry.flags?.["swade-better-setting"]?.fantasyCompanion;
        if (marker?.key !== fantasy.key) return false;
        if (fantasy.subject) return marker.subject === fantasy.subject && marker.lowering === fantasy.lowering;
        return marker.cast === cast.id;
      });
      if (previous) {
        // Reapplying a corrected choice replaces this cast's effect in place.
        const {start, ...patch} = effect;
        if (previous.flags["swade-better-setting"].fantasyCompanion.cast !== cast.id) {
          patch.start = start;
          if (!power?.powerTimer && previous.flags[MODULE_ID]?.powerTimer) patch[`flags.${MODULE_ID}.-=powerTimer`] = null;
        }
        await previous.update(patch);
        continue;
      }
    }
    if (!power?.arcaneProtection) { toCreate.push(effect); continue; }
    Hooks.callAll("swadeBetterPowersAdjustArcaneProtection",item,cast,effect);
    power.arcaneProtectionCast = cast.id;
    if (!timer && cast.protectionStart) effect.start = cast.protectionStart;
    const previous = token.actor.effects.find(entry => entry.flags?.[MODULE_ID]?.arcaneProtectionCast === cast.id);
    if (previous) await previous.update({[`flags.${MODULE_ID}.arcaneProtection`]: power.arcaneProtection});
    else toCreate.push(effect);
  }
  if (toCreate.length) await token.actor.createEmbeddedDocuments("ActiveEffect", toCreate);
  return true;
}

async function chooseOptions(item, config, choices) {
  const content = await foundry.applications.handlebars.renderTemplate(OPTIONS_TEMPLATE, {
    raised: choices.raise > 0,
    hasRaise: config.raiseLevels.length > 0,
    raiseOptions: config.raiseLevels.some(level => level > 1) ? Object.fromEntries([[0, sbsI18n("swade-better-powers.UI.Normal_a7248eeb45")], ...config.raiseLevels.map(level => [level, `Raised ${level}`])]) : null,
    raise: choices.raise,
    modifiers: config.modifiers.filter(modifier => modifier.options.some(option => option.hasEffects)).map(modifier => ({
      ...modifier, enabled: modifier.options.some(option => option.hasEffects && choices.modifierOptions?.[modifier.id] === option.id),
      options: modifier.options.filter(option => option.hasEffects).map(option => ({
        ...option, selected: choices.modifierOptions?.[modifier.id] === option.id
      }))
    }))
  });
  return foundry.applications.api.DialogV2.prompt({classes: ["sbp-dialog"], window: {title: sbsI18n("swade-better-powers.UI.CastOptions_64a5046db6", {p0: (item.name)})}, content,
    ok: {label: sbsI18n("swade-better-powers.UI.Save_1509f561f2"), callback: (_event, button) => ({
      raise: Number(button.form.elements.raise?.value ?? (button.form.elements.raised?.checked ? 1 : 0)),
      modifierOptions: Object.fromEntries([...button.form.querySelectorAll("[data-effect-modifier]")]
        .filter(select => select.closest(".form-group").querySelector(".sbp-use-modifier").checked)
        .map(select => [select.dataset.effectModifier, select.value]))
    })}, rejectClose: false});
}

const localChoices = new WeakMap();
function renderEffectControls(message, html) {
  const cast = getCast(message);
  if (!cast || !message.isContentVisible || (!message.isAuthor && !game.user.isGM)) return;
  const item = foundry.utils.fromUuidSync(cast.itemUuid);
  if (item?.type !== "power" || !item.actor?.isOwner) return;
  const context = message.flags?.[EFFECTS_ID]?.context;
  if (context?.opposition || context?.response) return;
  const config = effectConfig(item);
  const variants = Boolean(config.raiseLevels.length || config.modifiers.some(modifier => modifier.options.some(option => option.hasEffects)));
  if (!config.base.length && !config.coreProtection && !config.fantasy && !variants) return;
  const content = html.querySelector(".message-content");
  if (!content || content.querySelector(".sbp-effect-controls")) return;
  const group = document.createElement("div");
  group.className = "card-buttons flexrow sbp-effect-controls";
  const scene = game.scenes.get(message.speaker?.scene) ?? canvas.scene;
  const targets = castEffectTargetUuids(message, scene).map(uuid => foundry.utils.fromUuidSync(uuid))
    .filter(token => token?.actor && (!token.hidden || game.user.isGM || token.isOwner));
  let rows = content.querySelector(".sbe-target-responses");
  if (!rows && targets.length) {
    rows = document.createElement("section"); rows.className = "sbe-target-responses sbp-effect-targets"; content.append(rows);
  }
  const applyControls = [];
  const rowsByUuid = new Map(Array.from(rows?.querySelectorAll(".sbe-target-row") ?? [], row => [row.dataset.tokenUuid, row]));
  for (const token of targets) {
    let row = rowsByUuid.get(token.uuid);
    if (!row) {
      row = document.createElement("div"); row.className = "sbe-target-row"; row.dataset.tokenUuid = token.uuid;
      const name = document.createElement("span"); name.className = "sbe-target-name";
      const portrait = document.createElement("img"); portrait.src = token.texture.src; portrait.alt = "";
      name.append(portrait, token.name);
      const controls = document.createElement("span"); controls.className = "sbe-target-controls";
      row.append(name, controls); rows.append(row);
    }
    const apply = document.createElement("a");
    apply.className = "sbp-apply-target-effect"; apply.dataset.tokenUuid = token.uuid;
    apply.setAttribute("role", "button"); apply.tabIndex = 0;
    apply.setAttribute("aria-label", sbsI18n("swade-better-powers.UI.Applyeffectto_99a7a884ca", {p0: (token.name)})); apply.dataset.tooltipText = sbsI18n("swade-better-powers.UI.Applyeffectto_99a7a884ca", {p0: (token.name)});
    const icon = document.createElement("i"); icon.className = "fa-solid fa-wand-magic-sparkles"; apply.append(icon);
    row.querySelector(".sbe-target-controls").prepend(apply); applyControls.push(apply);
  }
  const options = document.createElement("button");
  options.type = "button";
  options.textContent = sbsI18n("swade-better-powers.UI.CastOptions_ac5c378894");
  let choices = localChoices.get(message) ?? castChoices(message, cast, config);
  let busy = false;
  const refresh = () => {
    const disabled = String(busy);
    for (const apply of applyControls) apply.setAttribute("aria-disabled", disabled);
    options.disabled = busy || !variants;
  };
  const run = action => async event => {
    event.preventDefault();
    event.stopPropagation();
    if (busy || !message.isContentVisible) return;
    busy = true;
    refresh();
    try { await action(event); }
    catch (error) { report(error); }
    finally { busy = false; refresh(); }
  };
  for (const apply of applyControls) {
    const handler = run(async event => {
      const token = foundry.utils.fromUuidSync(apply.dataset.tokenUuid);
      if (!token?.actor) throw new Error(sbsI18n("swade-better-powers.UI.Thistargetisnolongeravailable_b7ae36984d"));
      const request = {messageId: message.id, tokenUuid: token.uuid, choices};
      const successes = protectedCastSuccesses(message, cast, token) ?? castSuccesses(message, cast);
      const saved = message.getFlag(MODULE_ID, "effectChoices")?.messageId === message.id;
      const key = config.fantasy?.key;
      const chooseMode = ["deflection", "confusion", "slothspeed", "relief", "boostlower-trait"].includes(key)
        && !choices.modifierOptions?.[`fc-${key}`] && !(successes > 1 && ["deflection", "confusion"].includes(key));
      if (event.shiftKey || (!successes && !saved) || chooseMode ||
          (!["smite", "boostlower-trait"].includes(key) && !chosenEffects(config, choices, token.actor).length)) {
        const defaults = saved ? choices : {...choices, raise: Math.max(0, successes - 1)};
        const result = await promptCastOptions(item, defaults, token.name, !successes);
        if (!result) return;
        request.manual = true;
        request.choices = {raise: result.raise, modifierOptions: result.choices};
      }
      if (nativeSmiteAvailable(config, request.choices)) {
        const selected = request.manual || saved ? request.choices : {...request.choices, raise: Math.max(0, successes - 1)};
        if (await openNativeSmite({item, cast, message, token, choices: selected})) return;
      }
      request.choices = await recipientChoices(config, request.choices, token);
      if (!request.choices) return;
      if (token.actor.isOwner) await applyCastEffects(request, {user: game.user});
      else if (game.users.activeGM) await game.users.activeGM.query(QUERY, request);
      else throw new Error(sbsI18n("swade-better-powers.UI.AnactiveGMisneededto_c758fbf44c"));
    });
    apply.addEventListener("click", handler);
    apply.addEventListener("keydown", event => { if (["Enter", " "].includes(event.key)) void handler(event); });
  }
  options.addEventListener("click", run(async () => {
    const next = await chooseOptions(item, config, choices);
    if (!next) return;
    if (message.isOwner) {
      const previous = message.getFlag(MODULE_ID, "effectChoices");
      await message.setFlag(MODULE_ID, "effectChoices", {...next, messageId: message.id,
        modifierOptions: modifierOptionPatch(next.modifierOptions, previous?.modifierOptions)});
    }
    else localChoices.set(message, next);
    choices = next;
  }));
  if (variants) group.append(options);
  refresh();
  (content.querySelector(".swade-hud-power-cast") ?? content).append(group);
}

export function installApplyEffects() {
  CONFIG.queries[QUERY] = (request, context) => {
    if (!game.user.isGM) throw new Error(sbsI18n("swade-better-powers.UI.OnlyaGMcanapplyeffects_f2439b256e"));
    return applyCastEffects(request, context);
  };
  Hooks.on("renderApplicationV2", (app, html) => { void renderEffectEditor(app, html).catch(report); });
  Hooks.on("renderChatMessageHTML", renderEffectControls);
}
