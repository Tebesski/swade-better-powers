import {MODULE_ID, readPowerFlag, report, wrapMethod} from "./constants.mjs";
import {installPowers, readyPowers, openPowers} from "./powers.mjs";
import {renderCastingBreakdown} from "./casting-chat.mjs";
import {noPP} from "./power-rules.mjs";
import {castSuccesses, getCast, getPowerDamageChanges, getPowerDamageRaiseLevels, installCastResults, wardPreventedEffect} from "./cast-results.mjs";
import {combatModifierOptions, installApplyEffects, prepareCombatModifierEffects} from "./apply-effects.mjs";
import {installMaintenance, isDurationTracker} from "./maintenance.mjs";
import {installPowerTimers, openPowerTimers} from "./power-timers.mjs";
import {registerBehaviorCode} from "./behavior-code.mjs";
import {getPowerDamageOptions, installPowerDamage, prepareCastDamageModifiers, wirePowerDamageControls} from "./power-damage.mjs";
import {installCastOptions, openCastOptions} from "./cast-options.mjs";
import {getModifiers, modifierCostLabel, spellcastingEntries} from "./powers-data.mjs";
import {renderLibraryBehaviors, openModifierEditor, powerChatDescription} from "./power-modifiers.mjs";
import {ensureArcaneBackground} from "./spellcasting.mjs";
import {registerPowerRecoverySettings} from "./power-recovery.mjs";
import {installSmiteMacro} from "./smite-macro.mjs";

Hooks.once("init", registerBehaviorCode);
Hooks.once("init", registerPowerRecoverySettings);

Hooks.once("setup", () => {
  installPowers(wrapMethod);
  installCastResults();
  installApplyEffects();
  installMaintenance();
  installPowerTimers();
  installPowerDamage();
  installCastOptions();
  installSmiteMacro(wrapMethod);
  game.modules.get(MODULE_ID).api = Object.freeze({
    openPowers, openPowerTimers, renderLibraryBehaviors, openModifierEditor, getModifiers, powerChatDescription, renderCastingBreakdown, readPowerFlag, spellcastingEntries, usesNoPowerPoints: noPP, isDurationTracker, getPowerDamageChanges, wirePowerDamageControls, ensureArcaneBackground,
    modifierPenaltyLabel: (item, option) => noPP(item) ? modifierCostLabel(option, true) : undefined,
    getPowerDamageRaiseLevels, getPowerDamageOptions, prepareCastDamageModifiers, openCastOptions, combatModifierOptions, prepareCombatModifierEffects,
    canEditCastTrappings: (actor, {item, sbsResistance}) => !sbsResistance && item?.type === "power"
      && (!item.actor || item.actor.uuid === actor.uuid),
    getCastContext: message => {
      const cast = getCast(message);
      const successes = cast && castSuccesses(message, cast);
      return cast && {...cast, successes, activated: successes > 0 || wardPreventedEffect(message, cast), raises: Math.max(0, successes - 1)};
    }
  });
});
Hooks.once("ready", () => { void readyPowers(wrapMethod).catch(report); });
