import {t} from "./i18n.mjs";
import {MODULE_ID} from "./constants.mjs";
import {castSuccesses, getCast, updateCast} from "./cast-results.mjs";
import {coreArcaneProtection} from "./core-power-effects.mjs";
import {escapeHTML as E, getModifiers, getPowerRaises, modifierCostLabel} from "./powers-data.mjs";

const text = key => t(`${MODULE_ID}.CastOptions.${key}`);
const QUERY = `${MODULE_ID}.castOptions`;

export function modifierOptionPatch(next, previous) {
  const removed = Object.keys(previous ?? {}).filter(id => !Object.hasOwn(next, id));
  return {...next, ...Object.fromEntries(removed.map(id => [`-=${id}`, null]))};
}

export function castOptionChoices(item) {
  const template = game.modules.get("swade-better-templates")?.api?.readCastAutomation?.(item);
  const modifiers = new Map(getModifiers(item).map(modifier => [modifier.id, modifier]));
  for (const modifier of template?.modifiers ?? []) {
    const power = modifiers.get(modifier.id);
    const existing = new Set(power?.options.map(option => option.id));
    modifiers.set(modifier.id, power ? {...power, options: [...power.options,
      ...modifier.options.filter(option => !existing.has(option.id))]} : modifier);
  }
  const levels = [...new Set([...getPowerRaises(item), ...(template?.raises ?? [])].map(raise => raise.level))].sort((a, b) => a - b);
  const raisedEffects = item.flags?.[MODULE_ID]?.applyEffects?.raised;
  if (!levels.includes(1) && (raisedEffects?.length || coreArcaneProtection(item)
    || game.modules.get("swade-better-setting")?.api?.fantasyPower?.(item)?.hasRaise)) levels.unshift(1);
  return {modifiers: [...modifiers.values()].filter(modifier => modifier.options.length), raises: levels.map(level => ({level}))};
}

async function saveOptions({messageId, choices, raise}, {user}) {
  const message = game.messages.get(messageId), cast = message && getCast(message);
  const item = cast?.itemUuid && foundry.utils.fromUuidSync(cast.itemUuid);
  if (item?.type !== "power" || !item.actor || item.actor.uuid !== cast.actorUuid || !item.actor.testUserPermission(user, "OWNER") || !user.isGM && (message.blind
    || message.whisper.length && !message.whisper.includes(user.id) && message.author.id !== user.id)) throw new Error(text("Unavailable"));
  const available = castOptionChoices(item);
  const valid = new Map(available.modifiers.flatMap(modifier => {
    const option = modifier.options.find(option => option.id === choices?.[modifier.id]);
    return option ? [[modifier.id, option.id]] : [];
  }));
  const levels = [0, ...available.raises.map(entry => entry.level)];
  const level = levels.includes(Number(raise)) ? Number(raise) : 0;
  const next = structuredClone(cast);
  updateCast(next, item, valid, cast.tags?.includes("power-preparation"), null);
  const modifierOptions = Object.fromEntries(valid);
  const replacements = old => modifierOptionPatch(modifierOptions, old);
  next.modifierOptions = replacements(cast.modifierOptions);
  await message.update({[`flags.${MODULE_ID}.powerCast`]: next,
    [`flags.${MODULE_ID}.effectChoices`]: {messageId, raise: level, modifierOptions: replacements(message.getFlag(MODULE_ID, "effectChoices")?.modifierOptions)},
    "flags.swade-better-templates.castOptions": {raise: level, modifiers: [...valid.keys()], modifierOptions: replacements(message.getFlag("swade-better-templates", "castOptions")?.modifierOptions)}});
}

export async function openCastOptions(message) {
  const cast = getCast(message), item = cast?.itemUuid && foundry.utils.fromUuidSync(cast.itemUuid);
  if (!item?.actor?.isOwner || message.isContentVisible === false) return;
  const current = game.modules.get("swade-better-templates")?.api?.getChatCastOptions?.(message)
    ?? message.getFlag(MODULE_ID, "effectChoices") ?? {modifierOptions: cast.modifierOptions};
  const selected = await promptCastOptions(item, {...current, raise: current.raise ?? Math.max(0, castSuccesses(message, cast) - 1)});
  if (!selected) return;
  const choices = {...selected, messageId: message.id};
  if (game.user.isGM || message.isOwner) await saveOptions(choices, {user: game.user});
  else if (game.users.activeGM) await game.users.activeGM.query(QUERY, choices);
  else throw new Error(text("NeedsGM"));
}

export async function promptCastOptions(item, current = {}, recipients = "", unconfirmed = false) {
  const {modifiers, raises} = castOptionChoices(item);
  const availableLevels = [0, ...raises.map(entry => entry.level)];
  const raised = availableLevels.findLast(level => level <= (current.raise ?? 0)) ?? 0;
  const cost = option => game.modules.get(MODULE_ID)?.api?.modifierPenaltyLabel?.(item, option) ?? modifierCostLabel(option);
  const content = `<div class="standard-form sbp-cast-options-form">
    ${recipients ? `<p><strong>${E(item.name)}</strong> → ${E(recipients)}</p>` : ""}
    ${unconfirmed ? `<p class="hint">${E(t("swade-better-powers.UI.NoSuccess"))}</p>` : ""}
    ${raises.length ? `<label>${E(text("Raise"))}<select name="raise">${availableLevels.map(level =>
      `<option value="${level}" ${level === raised ? "selected" : ""}>${level === 0 ? E(t("swade-better-powers.UI.Normal_a7248eeb45")) : level === 1 ? E(t("swade-better-powers.UI.Raised_b4a8bf1f6b")) : level}</option>`).join("")}</select></label>` : ""}
    ${modifiers.map(modifier => `<div class="form-group"><label><input type="${["fc-deflection", "fc-relief", "fc-confusion", "fc-slothspeed", "fc-boostlower-trait"].includes(modifier.id) ? "hidden" : "checkbox"}" name="modifier" value="${E(modifier.id)}" ${current.modifierOptions?.[modifier.id] ? "checked" : ""}> ${E(modifier.name)}</label>
      <div class="form-fields"><select name="option.${E(modifier.id)}" aria-label="${E(modifier.name)}">${modifier.options.map(option =>
        `<option value="${E(option.id)}" ${current.modifierOptions?.[modifier.id] === option.id ? "selected" : ""}>${E(option.label || modifier.name)} (${E(cost(option))})</option>`).join("")}</select></div></div>`).join("")}
    ${!recipients && !modifiers.length && !raises.length ? `<p class="hint">${E(text("Empty"))}</p>` : ""}</div>`;
  return foundry.applications.api.DialogV2.prompt({window: {title: text("Title")}, classes: ["sbp-dialog"], position: {width: 480}, content, rejectClose: false,
    ok: {label: text("Apply"), callback: (_event, button) => {
      const data = new FormData(button.form);
      return {raise: Number(data.get("raise") ?? raised),
        choices: Object.fromEntries(data.getAll("modifier").map(id => [id, data.get(`option.${id}`)]))};
    }}});
}

export function installCastOptions() {
  CONFIG.queries[QUERY] = (data, context) => {
    if (!game.user.isGM) throw new Error(text("NeedsGM"));
    return saveOptions(data, context);
  };
  Hooks.on("renderChatMessageHTML", (message, root) => {
    const cast = getCast(message), item = cast?.itemUuid && foundry.utils.fromUuidSync(cast.itemUuid);
    if (!item?.actor?.isOwner || message.isContentVisible === false) return;
    const content = root.querySelector(".message-content");
    if (!content || content.querySelector(".sbp-cast-options-button")) return;
    root.classList.add("sbp-has-cast-options");
    const button = document.createElement("button"); button.type = "button"; button.className = "sbp-cast-options-button";
    button.textContent = text("Title");
    button.addEventListener("click", async event => {
      event.preventDefault(); event.stopPropagation(); button.disabled = true;
      try { await openCastOptions(message); } catch (error) { ui.notifications.error(error.message, {console: true}); }
      finally { button.disabled = false; }
    });
    const accordion = content.querySelector("details.modifiers");
    if (accordion) accordion.before(button); else content.append(button);
  });
}
