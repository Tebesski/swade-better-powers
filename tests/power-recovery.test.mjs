import assert from "node:assert/strict";
import test from "node:test";
import {MODULE_ID} from "../scripts/constants.mjs";
import {recoveryPerHour} from "../scripts/power-recovery.mjs";

test("SWADE recovery uses only the strongest recharge Edge and recognizes a stable SWID", () => {
  const rapid = {name: "Rapid Recharge"};
  const improved = {name: "Renamed Edge", system: {swid: "improved-rapid-recharge"}};
  const actor = {itemTypes: {edge: []}};
  assert.equal(recoveryPerHour(actor), 5);
  actor.itemTypes.edge.push(rapid, {...rapid});
  assert.equal(recoveryPerHour(actor), 10);
  actor.itemTypes.edge.push(improved);
  assert.equal(recoveryPerHour(actor), 20);
});

test("a custom base scales with recharge Edges before signed trait adjustments", () => {
  const adjust = value => ({flags: {[MODULE_ID]: {powerPointRecoveryAdjustment: value}}});
  const actor = {itemTypes: {edge: [{name: "Rapid Recharge (Imp)"}, adjust(1)], hindrance: [adjust(-3)]}};
  assert.equal(recoveryPerHour(actor, 3), 10);
  actor.itemTypes.hindrance.push(adjust(-99));
  assert.equal(recoveryPerHour(actor, 3), 0);
});
