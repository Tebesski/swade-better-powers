import {MODULE_ID, normalizeName} from "./constants.mjs";

export function coreArcaneProtection(item) {
  return item.type === "power" && normalizeName(item.system.swid || item.name).replaceAll(" ", "-") === "arcane-protection";
}

export function arcaneProtectionSource(item, raised, duration) {
  return {key: "arcane-protection", data: {
    name: item.name, img: item.img, type: "base", showIcon: 2,
    duration: {...(duration ?? {value: 5, units: "rounds"}), expiry: "turnEnd"},
    system: {changes: [], removeEffect: true}, flags: {[MODULE_ID]: {arcaneProtection: raised ? 4 : 2},
      "swade-better-effects": {tags: ["arcane-protection"]}}
  }};
}
