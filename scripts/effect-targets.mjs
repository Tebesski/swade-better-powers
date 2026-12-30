import {EFFECTS_ID} from "./constants.mjs";

export function castEffectTargetUuids(message, scene) {
  const tools = message.flags?.["swade-tools"]?.usetarget;
  const native = message.getFlag("swade", "targets");
  const uuids = tools ? String(tools).split(",").map(id => scene?.tokens.get(id)?.uuid)
    : native?.length ? native.map(target => target.uuid)
    : message.flags?.[EFFECTS_ID]?.context?.targetUuids ?? [];
  return [...new Set(uuids.filter(Boolean))];
}

