import assert from "node:assert/strict";
import test from "node:test";
import {smiteDefaults} from "../scripts/smite-macro.mjs";

test("Smite defaults follow the cast outcome and only selected modifiers", () => {
  const smite = {system: {ap: 0}};
  const modifiers = [{id: "greater-smite", options: [{id: "base", cost: 2}]},
    {id: "armor-piercing", options: [{id: "two", cost: 1}, {id: "four", cost: 2}, {id: "six", cost: 3}]}];
  const at = (raise, modifierOptions) => smiteDefaults(smite, modifiers, {raise, modifierOptions});
  assert.deepEqual(at(0, {}), {damageModifier: 2, armorPierce: 0, isHeavy: false});
  assert.deepEqual(at(3, {}), {damageModifier: 4, armorPierce: 0, isHeavy: false});
  assert.deepEqual(at(0, {"greater-smite": "base"}), {damageModifier: 4, armorPierce: 0, isHeavy: true});
  assert.deepEqual(at(1, {"greater-smite": "base", "armor-piercing": "four"}), {damageModifier: 6, armorPierce: 4, isHeavy: true});
});
