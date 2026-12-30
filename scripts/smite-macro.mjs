import {LEGACY_ID, MODULE_ID, report} from "./constants.mjs";
import {t} from "./i18n.mjs";
import {getCast, castSuccesses, protectedCastSuccesses, powerDuration} from "./cast-results.mjs";
import {castEffectTargetUuids} from "./effect-targets.mjs";
import {castOptionChoices} from "./cast-options.mjs";
import {durationRates, resolvePowerDuration} from "./durations.mjs";
import {escapeHTML} from "./powers-data.mjs";
import {trackPowerDuration} from "./maintenance.mjs";
import {queueActor} from "./spellcasting.mjs";

const macroCommand = /^(?:return\s+)?game\.swadeCore\.macros\.applySmiteEffect\(\s*\)\s*;?$/;
const key = value => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const marker = effect => effect.flags?.[LEGACY_ID]?.fantasyCompanion;
const approvedSmite = item => game.modules.get(LEGACY_ID)?.api?.fantasyPower?.(item)?.key === "smite";
let native, macroScope;

export function smiteDefaults(item, modifiers, {raise = 0, modifierOptions = {}} = {}) {
  let greater = !!modifierOptions["greater-smite"], armorPierce = Number(item?.system?.ap) || 0;
  let isHeavy = !!item?.system?.isHeavyWeapon;
  for (const modifier of modifiers) {
    const option = modifier.options.find(option => option.id === modifierOptions[modifier.id]);
    if (!option) continue;
    const keys = [key(modifier.id).replace(/^fc-/, ""), key(modifier.name)];
    if (keys.includes("greater-smite")) greater = true;
    if (keys.includes("heavy-weapon")) isHeavy = true;
    if (keys.some(id => ["armor-piercing", "armour-piercing", "ap"].includes(id))) {
      const explicit = key(option.label).match(/^(?:ap|armou?r-piercing)-(2|4|6)$/);
      armorPierce = explicit ? Number(explicit[1]) : Math.max(0, Math.min(3, Number(option.cost) || 0)) * 2;
    }
  }
  return {damageModifier: 2 + 2 * Number(raise > 0) + 2 * Number(greater), armorPierce: Math.min(6, Math.max(0, armorPierce)),
    isHeavy: greater || isHeavy};
}

function recordedTargets(message) {
  return castEffectTargetUuids(message, game.scenes.get(message.speaker?.scene) ?? canvas.scene);
}

function smiteMessage(scope, recipient) {
  const explicit = scope?.message?.documentName === "ChatMessage" ? scope.message : game.messages.get(
    typeof scope?.message === "string" ? scope.message : scope?.event?.target?.closest?.("[data-message-id]")?.dataset.messageId);
  const use = message => {
    if (!message?.isContentVisible || (!message.isAuthor && !game.user.isGM)) return;
    const cast = getCast(message);
    if (!cast || scope?.item && scope.item.uuid !== cast.itemUuid) return;
    const item = foundry.utils.fromUuidSync(cast.itemUuid);
    if (!item?.actor?.isOwner || !approvedSmite(item)) return;
    if (message !== explicit && item.actor.uuid !== recipient.actor.uuid && !recordedTargets(message).includes(recipient.document?.uuid)) return;
    return {item, cast, message};
  };
  if (explicit && getCast(explicit)) return use(explicit);
  const messages = game.messages.contents;
  for (let index = messages.length - 1; index >= 0; index--) {
    const context = use(messages[index]);
    if (context) return context;
  }
}

function castSelections({cast, message, token}) {
  if (!cast || !message) return {};
  const saved = message.flags?.[MODULE_ID]?.effectChoices;
  const successes = protectedCastSuccesses(message, cast, token) ?? castSuccesses(message, cast);
  if (saved?.messageId === message.id) return {raise: saved.raise ?? Number(!!saved.raised), modifierOptions: saved.modifierOptions};
  const template = message.flags?.["swade-better-templates"]?.castOptions;
  return {raise: template?.raise ?? Math.max(0, successes - 1), modifierOptions: template?.modifierOptions ?? cast.modifierOptions,
    unconfirmed: !successes};
}

// The publisher's macro builds its dialog and calls ActiveEffect.create synchronously.
// Adapt only those two calls, restoring the original methods before awaiting anything.
function withProperty(object, property, value, run) {
  const previous = Object.getOwnPropertyDescriptor(object, property);
  Object.defineProperty(object, property, {configurable: true, writable: true, value});
  try { return run(); }
  finally {
    if (previous) Object.defineProperty(object, property, previous);
    else delete object[property];
  }
}

const weaponChange = /^@Weapon\{(.+)\}\[(system\.(?:actions\.dmgMod|ap|isHeavyWeapon))\]$/;
function legacySmiteEffects(weapon) {
  return weapon.effects.filter(effect => effect.name === "Smite Modifiers" && effect.origin === weapon.actor.uuid
    && effect.system.changes.some(change => weaponChange.exec(change.key)?.[2] === "system.actions.dmgMod")
    && effect.system.changes.every(change => [weapon.id, weapon.name].includes(weaponChange.exec(change.key)?.[1])));
}

async function saveNativeSmite(data, weapon, {item, cast, message, choices}) {
  const actor = weapon.actor;
  if (!actor?.isOwner || actor.items.get(weapon.id) !== weapon) return;
  const changes = data.system.changes.flatMap(change => {
    const path = weaponChange.exec(change.key)?.[2];
    if (!path || path === "system.isHeavyWeapon" && change.value === false) return [];
    return [{...change, key: `@Weapon{${weapon.id}}[${path}]`}];
  });
  const value = Number(changes.find(change => change.key.endsWith("[system.actions.dmgMod]"))?.value) || 0;
  const nextCast = cast ?? {id: foundry.utils.randomID()};
  let timer;
  if (message && cast?.noPP) {
    const duration = resolvePowerDuration(cast.duration ?? powerDuration(item), cast.durationChanges, choices.raise ?? 0, durationRates());
    if (duration) timer = await trackPowerDuration(message, {...cast, duration}, {restoreMissing: true, item});
  }
  const source = {...data, origin: item.uuid, transfer: false, system: {...data.system, changes},
    flags: {[LEGACY_ID]: {fantasyCompanion: {key: "smite", subject: weapon.id, cast: nextCast.id, value, nativeDamage: true}},
      ...(timer && {[MODULE_ID]: {powerTimer: timer.uuid}})}};
  if (timer) ({start: source.start, duration: source.duration} = timer.toObject());
  Hooks.callAll("swadeBetterPowersPrepareAppliedEffect", item, nextCast, source, {timer});
  return queueActor(actor, async () => {
    const previous = actor.effects.find(effect => marker(effect)?.key === "smite" && marker(effect).subject === weapon.id);
    if (previous?.active && marker(previous).value > value && !await foundry.applications.api.DialogV2.confirm({
      window: {title: item.name}, rejectClose: false, defaultYes: false,
      content: `<p>${escapeHTML(t(`${MODULE_ID}.UI.ReplaceStronger`))}</p>`})) return;
    const legacy = legacySmiteEffects(weapon);
    const enabled = legacy.filter(effect => !effect.disabled);
    const disable = disabled => weapon.updateEmbeddedDocuments("ActiveEffect", enabled.map(effect => ({_id: effect.id, disabled})));
    if (enabled.length) await disable(true);
    let applied;
    try {
      if (previous) {
        if (!timer && previous.flags?.[MODULE_ID]?.powerTimer) source[`flags.${MODULE_ID}.-=powerTimer`] = null;
        if (marker(previous).cast !== nextCast.id && !timer) source.start = CONFIG.ActiveEffect.documentClass.getEffectStart();
        applied = await previous.update({...source, disabled: false}) ?? (previous.active ? previous : undefined);
      } else [applied] = await actor.createEmbeddedDocuments("ActiveEffect", [source]);
    } finally {
      if (!applied && enabled.length) await disable(false);
    }
    if (applied && legacy.length) await weapon.deleteEmbeddedDocuments("ActiveEffect", legacy.map(effect => effect.id));
  });
}

function configureNativeDialog(config, context) {
  const {actor, defaults, choices} = context;
  const apply = config.buttons?.find(button => button.action === "apply" && button.callback);
  if (!apply || !config.classes?.includes("swade-core-rules") || !config.content?.includes('name="damageModifier"')) return config;
  return {...config,
    render(event, dialog) {
      config.render?.(event, dialog);
      const form = dialog.element.querySelector('[name="damageModifier"]')?.closest("form");
      if (!form || form.dataset.sbpSmiteReady) return;
      form.dataset.sbpSmiteReady = "true";
      form.elements.damageModifier.value = defaults.damageModifier;
      form.elements.armorPierce.value = defaults.armorPierce;
      form.elements.isHeavy.checked = defaults.isHeavy;
      if (choices.unconfirmed) {
        const hint = form.ownerDocument.createElement("p");
        hint.className = "hint";
        hint.textContent = t(`${MODULE_ID}.UI.NoSuccess`);
        form.elements.weaponId.closest("fieldset")?.before(hint);
      }
    },
    buttons: config.buttons.map(button => button !== apply ? button : {...button, async callback(event, target, dialog) {
      const weapon = actor.items.get(target.form.elements.weaponId.value);
      if (!actor.isOwner || weapon?.type !== "weapon") return;
      const Effect = CONFIG.ActiveEffect.documentClass;
      const create = Effect.create;
      let result;
      const nativeResult = withProperty(Effect, "create", function (data, options) {
        if (options?.parent !== weapon || !data.system?.changes?.some(change => weaponChange.test(change.key))) return create.call(this, data, options);
        return result = saveNativeSmite(data, weapon, context);
      }, () => apply.callback(event, target, dialog));
      await nativeResult;
      return result;
    }})};
}

export async function openNativeSmite({item, cast, message, token, choices}) {
  const actor = token?.actor;
  if (!native || !actor?.isOwner || !approvedSmite(item) || !canvas.tokens) return false;
  const selected = choices ?? castSelections({cast, message, token});
  const context = {item, cast, message, actor, choices: selected,
    defaults: smiteDefaults(item, castOptionChoices(item).modifiers, selected)};
  const Dialog = foundry.applications.api.DialogV2;
  const wait = Dialog.wait;
  let dialog;
  const run = () => withProperty(Dialog, "wait", function (config) {
    return dialog = wait.call(this, configureNativeDialog(config, context));
  }, () => native());
  // Supply the chat recipient for the macro's synchronous recipient lookup.
  // Canvas selection and control hooks keep their current state.
  await withProperty(canvas.tokens, "controlled", [token.object ?? token], run);
  await dialog;
  return true;
}

export function installSmiteMacro(wrapMethod) {
  const macros = game.swadeCore?.macros;
  if (typeof macros?.applySmiteEffect !== "function") return;
  native = macros.applySmiteEffect.bind(macros);
  wrapMethod(CONFIG.Macro.documentClass.prototype, "execute", function (original, scope, ...args) {
    if (this.type !== "script" || !macroCommand.test(this.command.trim())) return original(scope, ...args);
    const previous = macroScope;
    try { macroScope = scope; return original(scope, ...args); }
    finally { macroScope = previous; }
  });
  macros.applySmiteEffect = (...args) => {
    const scope = macroScope;
    const controlled = canvas.tokens?.controlled ?? [];
    const recipient = scope?.token?.actor ? scope.token : controlled.length === 1 ? controlled[0] : null;
    if (!recipient?.actor?.isOwner) return native(...args);
    const context = smiteMessage(scope, recipient) ?? {item: scope?.item};
    if (!approvedSmite(context.item)) return native(...args);
    return openNativeSmite({...context, token: recipient}).catch(report);
  };
}
