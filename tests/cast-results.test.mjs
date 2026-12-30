import assert from "node:assert/strict";
import test from "node:test";
import {parseDuration, castSuccesses, getPowerDamageChanges} from "../scripts/cast-results.mjs";
import {getPowerDamageOptions} from "../scripts/power-damage.mjs";
import {resolvePowerDuration} from "../scripts/durations.mjs";

test("modifier duration changes run before the highest applicable earned raise", () => {
  const adjustment = (operation, amount, unit = "") => ({enabled: true, system: {operation, amount, unit}});
  const changes = {modifiers: [adjustment("add", 2)], raises: [
    {level: 1, changes: [adjustment("subtract", 1)]},
    {level: 2, changes: []},
    {level: 3, changes: [adjustment("override", 1, "minutes"), adjustment("subtract", 1, "rounds")]}
  ]};
  assert.deepEqual(resolvePowerDuration({value: 2, units: "rounds"}, changes, 2), {value: 3, units: "rounds"});
  assert.deepEqual(resolvePowerDuration({value: 2, units: "rounds"}, changes, 3), {value: 54, units: "seconds"});
  assert.equal(resolvePowerDuration({value: 2, units: "rounds"}, {modifiers: [adjustment("subtract", 2)]}, 0), null);
});

test("positive durations use Foundry v14's native duration units", () => {
  for (const input of ["1", " 1 ROUND ", "1r", "1 rd", "1 rnd.", "1-round"]) {
    assert.deepEqual(parseDuration(input), {value: 1, units: "rounds"}, input);
  }
  for (const input of ["2m", "2 Mins.", "2 minutes", "2-minute"]) {
    assert.deepEqual(parseDuration(input), {value: 2, units: "minutes"}, input);
  }
  for (const input of ["3h", "3hrs", "3 hr.", "3 hours"]) {
    assert.deepEqual(parseDuration(input), {value: 3, units: "hours"}, input);
  }
  assert.deepEqual(parseDuration("1.5 minutes"), {value: 90, units: "seconds"});
  for (const input of ["0", "-2 rounds", "0.5h", "instant", "Special (2 hours)", "1d6 rounds", "2 days"]) {
    assert.equal(parseDuration(input), null, input);
  }
});

test("cast outcomes account for the target number and critical failure", () => {
  const message = (total, values) => ({flags: {}, rolls: [{total, terms: [], dice: values.map(total => ({total}))}]});
  assert.equal(castSuccesses(message(12, [5, 6]), {targetNumber: 8}), 2);
  assert.equal(castSuccesses(message(7, [5, 6]), {targetNumber: 8}), 0);
  assert.equal(castSuccesses(message(12, [1, 1]), {targetNumber: 4}), 0);
});

test("modifier-only damage is discoverable on failed casts without granting damage from a failed roll", () => {
  const row = {source: "Damaging", change: {type: "addDamageDice", enabled: true, system: {formula: "2d4x"}}};
  const cast = {itemUuid: "Actor.caster.Item.launch", targetNumber: 4, damageChanges: {modifiers: [row], raises: []}};
  const message = {flags: {}, rolls: [{total: 2, terms: [], dice: []}], getFlag: () => cast};
  assert.deepEqual(getPowerDamageChanges(message), []);
  assert.deepEqual(getPowerDamageChanges(message, undefined, {preview: true}), [row]);
  const oldGame = globalThis.game, oldFoundry = globalThis.foundry;
  const item = {uuid: cast.itemUuid, actor: {}, system: {damage: "", actions: {additional: {}}}};
  globalThis.game = {modules: {get: () => null}};
  globalThis.foundry = {utils: {fromUuidSync: () => item}};
  try {
    const preview = getPowerDamageOptions(message, {preview: true});
    assert.equal(preview.hasDamage, true);
    assert.match(preview.formula, /2d4x/);
    assert.equal(getPowerDamageOptions(message).hasDamage, false);
  } finally { globalThis.game = oldGame; globalThis.foundry = oldFoundry; }
});

test("damage respects a saved Normal choice with Better Templates disabled", () => {
  const cast = {targetNumber: 4, damageChanges: {raises: [{level: 1, changes: [
    {source: "Raised 1", change: {type: "addDamageDice", enabled: true, system: {formula: "1d6"}}}
  ]}]}};
  const message = {flags: {"swade-better-templates": {castOptions: {raise: 0}}}, rolls: [{total: 8, terms: [], dice: []}], getFlag: scope => {
    assert.equal(scope, "swade-better-powers");
    return cast;
  }};
  assert.equal(getPowerDamageChanges(message, 1).length, 1);
  assert.deepEqual(getPowerDamageChanges(message), []);
});
