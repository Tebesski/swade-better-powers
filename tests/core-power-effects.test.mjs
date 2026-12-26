import assert from "node:assert/strict";
import test from "node:test";
import {arcaneProtectionSource, coreArcaneProtection} from "../scripts/core-power-effects.mjs";
import {protectedCastSuccesses, wardPreventedEffect} from "../scripts/cast-results.mjs";

test("warded casts activate only when accepted penalties account for the failure", () => {
  const ward = {label: "Ward", value: -2}, resistance = {label: "Resistance", value: -2};
  const context = {targetUuids: ["a"], arcaneProtection: {a: ward}, arcaneResistance: {a: resistance}};
  const roll = {total: 0, modifiers: [ward, resistance]};
  const message = {flags: {"swade-better-effects": {context}}, rolls: [roll]};
  assert.equal(wardPreventedEffect(message, {}), true);
  roll.modifiers = [{...ward, ignore: true}, resistance];
  assert.equal(wardPreventedEffect(message, {}), false);
  roll.total = 2;
  assert.equal(wardPreventedEffect(message, {}), true);
  roll.isCritfail = true;
  assert.equal(wardPreventedEffect(message, {}), false);
});

test("generates base and raised Arcane Protection effects with the native duration schema", () => {
  const item = {type: "power", name: "Warding Charm", system: {swid: "arcane-protection"}};
  assert.equal(coreArcaneProtection(item), true);
  assert.equal(coreArcaneProtection({...item, name: "Arcane Protection", system: {}}), true);
  const ordinary = arcaneProtectionSource(item, false);
  const raised = arcaneProtectionSource(item, true, {value: 6, units: "rounds"});
  assert.equal(ordinary.data.flags["swade-better-powers"].arcaneProtection, 2);
  assert.equal(raised.data.flags["swade-better-powers"].arcaneProtection, 4);
  assert.deepEqual(ordinary.data.duration, {value: 5, units: "rounds", expiry: "turnEnd"});
  assert.equal(raised.data.duration.value, 6);
});

test("uses the target's result when protection can change a shared cast and avoids applying it twice", () => {
  const context = {traitApplied: 0};
  globalThis.game = {modules: new Map([["swade-better-effects", {api: {
    getRollContext: () => context,
    traitAdjustment: (_context, token) => ({value: token.adjustment,
      applied: token.adjustment ? [{arcaneProtection: true}] : []})
  }}]])};
  const message = {flags: {}, rolls: [{total: 7, terms: []}]};
  const cast = {targetNumber: 4};
  assert.equal(protectedCastSuccesses(message, cast, {adjustment: -4}), 0);
  assert.equal(protectedCastSuccesses(message, cast, {adjustment: 0}), undefined);
  context.traitApplied = -4;
  assert.equal(protectedCastSuccesses(message, cast, {adjustment: -4}), 1);
});
