import {t as sbsI18n} from "./i18n.mjs";
import {effectsAPI, MAINTENANCE, MODULE_ID, normalizeName, PREPARATION, readPowerFlag} from "./constants.mjs";
import {noPP, noPPForActor, spellcastingEntries, powerPointBreakdown} from "./powers-data.mjs";
import {startCast, updateCast} from "./cast-results.mjs";
import {powerDurationEnded} from "./maintenance.mjs";
import {importSwadeTools} from "./tools-imports.mjs";
import {powerDescription} from "./power-modifiers.mjs";

export {noPP};
const rollCosts = new WeakMap();
async function withPowerCost(power, card, action, roll) {
  if (action !== "formula" && power.system.actions?.additional?.[action]?.type !== "trait") return roll();
  const cost = card.querySelector("input.pp-adjust")?.valueAsNumber;
  if (!Number.isFinite(cost)) return roll();
  const captured = {cost: Math.max(0, cost)};
  rollCosts.set(power, captured);
  try { return await roll(); }
  finally { if (rollCosts.get(power) === captured) rollCosts.delete(power); }
}
export function maintainedPowers(actor) {
  const maintained = actor.itemTypes.power.filter(item => readPowerFlag(item, "maintained"));
  return maintained.length ? maintained.filter(noPPForActor(actor)) : maintained;
}
const powerModifier = (actor, item, flag, value, trappings) => effectsAPI()?.powerRollModifier?.(actor, item, flag, value, trappings) ?? value;
export const preparation = (actor, item, trappings) => powerModifier(actor, item, PREPARATION, 2, trappings);

export function castingPenalty(item,cost) {
  const base = -Math.ceil(Math.max(0,cost)/2);
  const reduction = {value:0};
  globalThis.Hooks?.callAll?.("swadeBetterPowersCastingPenaltyRelief",item,reduction);
  return Math.min(0,base+reduction.value);
}

export function powerRollModifiers(actor, skill, modifiers, options) {
  const item = options?.item;
  if (options?.sbsResistance || (item?.actor && item.actor.uuid !== actor.uuid)) return;
  const isPower = item?.type === "power";
  const capturedCost = isPower ? rollCosts.get(item)?.cost : undefined;
  const castingCost = isPower ? Math.max(0, options.sbsPowerCost ?? capturedCost ?? item.system.ppModifiers.cost) : undefined;
  if (isPower) rollCosts.delete(item);
  const traits = new Set([skill?.name ?? skill, skill?.system?.swid].map(normalizeName).filter(Boolean));
  let matchesEntry;
  const entryTrait = () => matchesEntry ??= spellcastingEntries(actor).some(entry => traits.has(normalizeName(entry.trait)));
  const rawArcaneSkill = (!item || item.type === "skill") && skill?.type === "skill"
    && (entryTrait() || actor.itemTypes.power.some(power => traits.has(normalizeName(power.system.actions.trait))));
  if (!isPower && !rawArcaneSkill && (item || !entryTrait())) return;
  if (isPower && game.settings.get("swade", "noPowerPoints")) {
    // Replace the world's native casting penalty so explicit per-entry overrides work both ways.
    const powerLabel = game.i18n.localize("TYPES.Item.power");
    for (let index = modifiers.length - 1; index >= 0; index--) if (modifiers[index].label === powerLabel) modifiers.splice(index, 1);
  }
  if (isPower || rawArcaneSkill) {
    let value;
    for (const effect of actor.effects ?? []) {
      const periods = effect.flags[MODULE_ID]?.maintenance;
      if (!Number.isInteger(periods) || periods < 1 || !effect.active || powerDurationEnded(effect)) continue;
      value ??= powerModifier(actor, item, MAINTENANCE, -1);
      if (value) modifiers.push({label: effect.name, value: value * periods});
    }
  }
  if (isPower && noPP(item)) {
    const penalty = castingPenalty(item,castingCost);
    modifiers.push({label: sbsI18n("swade-better-powers.UI.NoPowerPoints_fbaa49cd57"), value: penalty,
      sbsPowerBreakdown: powerPointBreakdown(item.name, item.system.ppModifiers.cost, [], castingCost)});
  }
  const maintained = maintainedPowers(actor).length;
  if (maintained) modifiers.push({label: sbsI18n("swade-better-powers.UI.Maintainedpowers_c7f4f8ec59"), value: -maintained});
  return castingCost;
}

export function installPowerRules(wrapMethod) {
  const powerModel = CONFIG.Item.dataModels.power.prototype;
  wrapMethod(powerModel, "_canExpendResources", function (_original, cost = 1) {
    if (this.innate || noPP(this.parent)) return true;
    return Number(this.parent.actor?.system.powerPoints?.[this.arcane || "general"]?.value ?? 0) >= Math.max(0, cost);
  });
  wrapMethod(CONFIG.Item.documentClass.prototype, "getChatData", async function (original, ...args) {
    const data = await original(...args);
    if (this.type === "power") {
      data.settingRules.noPowerPoints = noPP(this);
      const description = powerDescription(this);
      if (description !== this.system.description) {
        data.data.description = await foundry.applications.ux.TextEditor.implementation.enrichHTML(description, args[0]);
      }
    }
    return data;
  });
  // Capture total cost from native character and chat-card controls, including ad-hoc PP adjustments.
  wrapMethod(game.swade.sheets.CharacterSheet.prototype, "_handleItemActions", function (original, event) {
    const card = event.currentTarget?.closest(".chat-card.item-card");
    const power = this.actor.items.get(card?.dataset.itemId);
    if (power?.type !== "power") return original(event);
    return withPowerCost(power, card, event.currentTarget.dataset.action, () => original(event));
  });
  wrapMethod(CONFIG.ChatMessage.dataModels.itemCard.prototype, "_handleButtonClick", async function (original, event, button, html) {
    const item = this._item;
    if (item?.type !== "power") return original(event, button, html);
    if (button.dataset.action !== "pp-adjust") {
      return withPowerCost(item, html, button.dataset.action, () => original(event, button, html));
    }
    if (!noPP(item) && item.actor?.isOwner) {
      const key = `system.powerPoints.${item.system.arcane || "general"}.value`;
      const input = html.querySelector("input.pp-adjust")?.valueAsNumber;
      const cost = Number.isFinite(input) ? Math.max(0, input) : item.system.ppModifiers.cost;
      const current = foundry.utils.getProperty(item.actor, key) ?? 0;
      await item.actor.update({[key]: Math.max(0, current + (button.dataset.adjust === "plus" ? cost : -cost))});
    }
  });
  const castItems = new WeakMap();
  const prepare = (actor, trait, roll, modifiers, options) => {
    const cost = powerRollModifiers(actor, trait, modifiers, options);
    if (cost === undefined) return;
    const item = options.item;
    roll.options.sbsPowerCost = cost;
    castItems.set(roll, item);
    const cast = startCast(roll, actor, item, noPP(item), roll.targetNumber);
    updateCast(cast, item);
  };
  // SWADE forwards the casting item for skills. Its attribute dialog omits it.
  wrapMethod(game.swade.RollDialog, "asPromise", function (original, context) {
    const item = castItems.get(context.roll);
    return original(item ? {...context, item} : context);
  });
  Hooks.on("swadePreRollAttribute", prepare);
  Hooks.on("swadePreRollSkill", prepare);
}

export async function installToolsPowerRules(wrapMethod) {
  if (game.modules.get("swade-better-combat")?.active || !game.modules.get("swade-tools")?.active) return;
  const [{default: CharRoll}, {default: BasicRoll}] = await importSwadeTools("scripts/class/CharRoll.js", "scripts/class/BasicRoll.js");
  wrapMethod(CharRoll.prototype, "isItem", function (original, item, count = true) {
    const result = original(item, count);
    if (item.type === "power") this.manageshots = count && !noPP(item);
    return result;
  });
  wrapMethod(CharRoll.prototype, "useShots", function (original, shots) {
    if (this.item?.type === "power" && Number.isFinite(Number(shots))) this.sbsPowerCost = Math.max(0, Number(shots));
    return original(shots);
  });
  wrapMethod(CharRoll.prototype, "powerCount", function (original, ...args) {
    if (noPP(this.item)) { this.manageshots = false; return; }
    return original(...args);
  });
  wrapMethod(BasicRoll.prototype, "buildRoll", async function (original, die, wild, modifier, rof) {
    if (this.rolltype === "damage" || this.rolltype === "resist") return original(die, wild, modifier, rof);
    const mods = [];
    if (this.item?.type !== "power") {
      const skill = this.rolltype === "skill" && this.actor?.itemTypes.skill.find(skill => skill.name === this.skillName);
      if (skill) powerRollModifiers(this.actor, skill, mods, {item: this.item});
      return original(die, wild, mods.length ? Number(modifier || 0) + mods.reduce((sum, mod) => sum + mod.value, 0) : modifier, rof);
    }
    const cost = Math.max(0, this.sbsPowerCost ?? this.item.system.ppModifiers.cost);
    powerRollModifiers(this.actor, this.skillName, mods, {item: this.item, sbsPowerCost: cost});
    // Tools puts the global NPP modifier into its own numeric modifier input.
    const native = game.settings.get("swade", "noPowerPoints") ? -Math.ceil(this.item.system.pp / 2) : 0;
    const prepared = this.sbpPrepared && noPP(this.item) ? preparation(this.actor, this.item, this.sbpTrappings?.power) : 0;
    const roll = await original(die, wild, Number(modifier || 0) - native + prepared + mods.reduce((sum, mod) => sum + mod.value, 0), rof);
    const cast = startCast(roll, this.actor, this.item, noPP(this.item), this.targetNumber);
    if (this.sbpTrappings) cast.trappings = this.sbpTrappings;
    updateCast(cast, this.item, this.sbpChoices, prepared !== 0, this.sbpForm);
    effectsAPI()?.setPowerPreparation?.(roll, prepared !== 0);
    if (noPP(this.item)) roll.options.sbsPowerBreakdown = this.sbsPowerBreakdown
      ?? powerPointBreakdown(this.item.name, this.item.system.ppModifiers.cost, [], cost);
    return roll;
  });
}
