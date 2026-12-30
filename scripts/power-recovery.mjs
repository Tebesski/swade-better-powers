import {MODULE_ID, readPowerFlag} from "./constants.mjs";
import {t} from "./i18n.mjs";
import {isPowerTimer, powerDurationEnded} from "./maintenance.mjs";
import {escapeHTML, spellcastingEntries} from "./powers-data.mjs";
import {queueActor} from "./spellcasting.mjs";

const enabledSetting = "restPowerPointRecovery";
const baseSetting = "basePowerPointRecovery";
const adjustmentFlag = "powerPointRecoveryAdjustment";
const label = key => t(`${MODULE_ID}.Recovery.${key}`);
const rechargeEdges = new Map([["rapid-recharge", 2], ["improved-rapid-recharge", 4],
  ["rapid-recharge-improved", 4], ["rapid-recharge-imp", 4]]);
const edgeKey = value => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const coreRecovery = 5;

export function registerPowerRecoverySettings() {
  game.settings.register(MODULE_ID, enabledSetting, {
    name: label("UseRest"), hint: label("UseRestHint"), scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(MODULE_ID, baseSetting, {
    name: label("BaseRate"), hint: label("BaseRateHint"), scope: "world", config: true,
    type: new foundry.data.fields.NumberField({integer: true, min: 0, initial: coreRecovery, nullable: false})
  });
}

export const usesRestRecovery = () => game.settings.get(MODULE_ID, enabledSetting);

export function recoveryPerHour(actor, base = coreRecovery) {
  let multiplier = 1, adjustment = 0;
  for (const type of ["edge", "hindrance"]) {
    for (const item of actor.itemTypes?.[type] ?? []) {
      if (type === "edge") {
        const rate = rechargeEdges.get(edgeKey(item.system?.swid)) ?? rechargeEdges.get(edgeKey(item.name)) ?? 1;
        multiplier = Math.max(multiplier, rate);
      }
      const bonus = item.flags?.[MODULE_ID]?.[adjustmentFlag];
      if (Number.isSafeInteger(bonus)) adjustment += bonus;
    }
  }
  return Math.max(0, base * multiplier + adjustment);
}

export function refreshPowerPoints(actor, entryId) {
  return queueActor(actor, async () => {
    if (!actor.isOwner) return;
    const entry = spellcastingEntries(actor).find(candidate => candidate.id === entryId);
    if (!entry || (entry.noPowerPoints ?? game.settings.get("swade", "noPowerPoints"))) return;
    const {arcane} = entry;
    const pool = () => actor.system.powerPoints?.[arcane];
    const before = pool();
    if (!before || before.value >= before.max) return;
    const rest = usesRestRecovery();
    const amount = rest ? recoveryPerHour(actor, game.settings.get(MODULE_ID, baseSetting)) : Infinity;
    if (!amount) return;
    const maintaining = rest && (actor.itemTypes.power?.some(power => readPowerFlag(power, "maintained")) || actor.effects?.some(effect =>
      isPowerTimer(effect) && readPowerFlag(effect, "maintenance") && effect.active && !powerDurationEnded(effect)));
    if (maintaining && !await foundry.applications.api.DialogV2.confirm({window: {title: label("RestRefresh")},
      classes: ["sbp-dialog"], content: `<p>${escapeHTML(label("MaintainingHint"))}</p>`, defaultYes: false, rejectClose: false})) return;
    const current = pool();
    if (!current || current.value >= current.max) return;
    const restored = Math.min(amount, current.max - current.value);
    const source = actor._source.system.powerPoints?.[arcane]?.value ?? current.value;
    return actor.update({system: {powerPoints: {[arcane]: {value: source + restored}}}});
  });
}

export function renderRecoveryAdjustment(app, root) {
  const item = app.document;
  if (!["edge", "hindrance"].includes(item?.type)) return;
  const properties = root.querySelector('.tab[data-tab="properties"][data-group="main"]');
  const path = `flags.${MODULE_ID}.${adjustmentFlag}`;
  if (!properties || properties.querySelector(`[name="${path}"]`)) return;
  const doc = properties.ownerDocument;
  const row = doc.createElement("label"), caption = doc.createElement("span"), fields = doc.createElement("span"), input = doc.createElement("input");
  row.className = "form-group";
  row.dataset.tooltip = label("AdjustmentHint");
  caption.textContent = label("Adjustment");
  fields.className = "form-fields";
  input.type = "number";
  input.step = "1";
  input.dataset.dtype = "Number";
  input.name = path;
  input.placeholder = "0";
  input.value = item.flags?.[MODULE_ID]?.[adjustmentFlag] ?? "";
  input.disabled = !app.isEditable;
  fields.append(input);
  row.append(caption, fields);
  properties.append(row);
}
