import assert from "node:assert/strict";
import test from "node:test";
import {arcaneProtectionSource, coreArcaneProtection} from "../scripts/core-power-effects.mjs";
import {protectedCastSuccesses} from "../scripts/cast-results.mjs";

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
