import assert from "node:assert/strict";
import {chromium} from "playwright";

const browser = await chromium.launch({headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE,
  args: ["--enable-unsafe-swiftshader"]});
const page = await browser.newPage({viewport: {width: 1440, height: 1100}});
const errors = [];
page.on("pageerror", error => errors.push(error.message));
const powers = "swade-better-powers";
const effects = "swade-better-effects";
const templates = "swade-better-templates";
const rollButton = () => page.locator('.roll-dialog button[type="submit"]:not([name="extra"])');
try {
  await page.goto(process.env.FOUNDRY_QA_URL ?? "http://localhost:30001");
  await page.locator('select[name="userId"]').selectOption({label: "Gamemaster"});
  await page.getByRole("button", {name: "Join Game Session", exact: true}).click();
  await page.waitForFunction(() => globalThis.game?.ready);
  assert.equal(await page.evaluate(() => game.world.id), "better-setting-qa", "Disposable world required");
  await page.addStyleTag({content: "#notifications{pointer-events:none!important}"});
  await page.evaluate(async ({powers, effects, templates}) => {
    const actor = await Actor.create({name: "Trappings QA", type: "character",
      effects: [{name: "Ice affinity", type: "base", flags: {[effects]: {rules: [{
        selector: "global:trait", type: "add", value: 2, predicate: {op: "flag", source: "roll", flag: "trapping-ice"}
      }]}}}],
      items: [{name: "Spellcasting", type: "skill", system: {attribute: "smarts"}},
        {name: "Elemental Blast", type: "power", system: {pp: 1, trapping: "fire", damage: "2d6", actions: {trait: "Spellcasting"}},
          flags: {[effects]: {tags: ["arcane-tag"]}, [templates]: {automation: {
            enabled: true, shapes: ["small"], expiration: {enabled: false},
            behaviors: [{id: "damage", type: "rollDamage", enabled: true, triggers: ["onPlace"],
              system: {formula: "2d6", flags: "burning, damage-force", flavor: "Elemental blast damage"}}]
          }}}}]});
    const power = actor.items.getName("Elemental Blast");
    const scene = await Scene.create({name: "Trappings QA", width: 800, height: 800, grid: {size: 100},
      tokens: [{actorId: actor.id, name: actor.name, actorLink: true, x: 100, y: 100}]});
    globalThis.trappingsQA = {actor, power, scene, powers, effects, templates};
    await scene.activate();
    await scene.view();
    await power.sheet.render({force: true});
  }, {powers, effects, templates});
  await page.locator('.swade-item-sheet nav [data-tab="properties"]').click();
  await page.locator(".sbp-apply-effects + .sbp-trapping-sets").getByRole("button", {name: "Add Trapping Set"}).click();
  assert.equal(await page.locator('.dialog [name="setName"]').count(), 0);
  await page.locator('.dialog [name="trappings"]').fill("ice, frost");
  await page.locator('.dialog button[data-action="ok"]').click();
  await page.waitForFunction(() => trappingsQA.power.getFlag(trappingsQA.powers, "trappingSets")?.[0]?.trappings.includes("ice"));
  await page.locator('.dialog [name="trappings"]').waitFor({state: "detached"});
  await page.locator(".sbp-trapping-sets").getByRole("button", {name: "Edit", exact: true}).click();
  assert.equal(await page.locator('.dialog [name="trappings"]').inputValue(), "ice, frost");
  await page.locator('.dialog [name="trappings"]').fill("ice, frost, snow");
  await page.locator('.dialog').getByRole("button", {name: "Choose a damage type"}).click();
  await page.locator('.sbs-picker [data-key="damage-cold"]').click();
  await page.locator('.dialog button[data-action="ok"]').click();
  await page.waitForFunction(() => trappingsQA.power.getFlag(trappingsQA.powers, "trappingSets")?.[0]?.trappings.includes("snow"));
  await page.evaluate(async () => {
    const {actor, power} = trappingsQA;
    await power.sheet.close();
    void actor.rollSkill(actor.items.getName("Spellcasting").id, {item: power});
  });
  const rollTrappings = page.locator(".sbp-cast-trappings");
  await page.locator(".sbp-cast-trappings + fieldset.formula").waitFor();
  const input = rollTrappings.getByRole("combobox", {name: "Trappings", exact: true});
  assert.equal(await input.inputValue(), "fire, burning");
  const menu = rollTrappings.getByRole("button", {name: "Show trapping sets"});
  await menu.click();
  await menu.click();
  assert.equal(await rollTrappings.getByRole("listbox").isVisible(), false);
  await menu.click();
  await rollTrappings.getByRole("option", {name: "ice, frost, snow, damage-cold"}).click();
  assert.equal(await rollTrappings.getByRole("listbox").isVisible(), false);
  await page.waitForFunction(() => document.querySelector(".roll-dialog ul.modifiers")?.textContent.includes("Ice affinity"));
  assert.equal(await input.inputValue(), "ice, frost, snow, damage-cold");
  await input.fill("ice, shatter, damage-cold");
  await rollButton().click();
  await page.waitForFunction(() => game.messages.contents.some(msg =>
    msg.getFlag(trappingsQA.powers, "powerCast")?.itemUuid === trappingsQA.power.uuid));
  const cast = await page.evaluate(() => {
    const q = trappingsQA;
    q.message = game.messages.contents.findLast(msg => msg.getFlag(q.powers, "powerCast")?.itemUuid === q.power.uuid);
    return {trappings: q.message.getFlag(q.powers, "powerCast").trappings,
      flags: game.modules.get(q.effects).api.getRollContext(q.message).roll, saved: q.power.system.trapping};
  });
  assert.deepEqual(cast.trappings.power, ["ice", "shatter", "damage-cold"]);
  assert.equal(Object.values(cast.trappings.template)[0], "ice, shatter, damage-cold");
  assert.ok(cast.flags.includes("damage-cold") && !cast.flags.includes("damage-fire") && !cast.flags.includes("trapping-damage-cold"));
  assert.ok(cast.flags.includes("trapping-ice") && cast.flags.includes("arcane-tag") && !cast.flags.includes("trapping-fire"));
  assert.equal(cast.saved, "fire");
  await rollButton().waitFor({state: "detached"});
  console.log("PASS trapping set editor, roll dialog, Better Effects casting modifier, and cast snapshot");

  await page.evaluate(() => {
    const q = trappingsQA;
    const projection = game.modules.get(q.powers).api.getPowerDamageOptions(q.message);
    void q.power.rollDamage(projection.options);
  });
  await rollButton().click();
  await page.waitForFunction(() => game.messages.contents.some(msg => {
    const context = msg.getFlag(trappingsQA.effects, "context");
    return context?.rollType === "damage" && context.itemUuid === trappingsQA.power.uuid;
  }));
  const damageFlags = await page.evaluate(() => game.messages.contents.map(msg => msg.getFlag(trappingsQA.effects, "context"))
    .findLast(context => context?.rollType === "damage" && context.itemUuid === trappingsQA.power.uuid).roll);
  assert.ok(damageFlags.includes("trapping-ice") && !damageFlags.includes("trapping-fire"));
  assert.ok(damageFlags.includes("damage-cold") && !damageFlags.includes("damage-fire"));
  await rollButton().waitFor({state: "detached"});

  await page.waitForFunction(() => canvas.ready && canvas.scene?.id === trappingsQA.scene.id);
  await page.evaluate(async () => {
    const q = trappingsQA;
    const [token] = q.scene.tokens.contents;
    [q.region] = await q.scene.createEmbeddedDocuments("Region", [{name: q.power.name,
      shapes: [{type: "circle", x: 150, y: 150, radius: 120}], levels: [canvas.level.id],
      flags: {swade: {origin: q.power.uuid, preset: "sbt"}, [q.templates]: {chatMessageId: q.message.id,
        placement: {tokenId: token.id}}}}]);
  });
  await rollButton().waitFor();
  const templateRoll = await page.evaluate(() => {
    const q = trappingsQA;
    const dialog = [...foundry.applications.instances.values()].find(app => app.ctx?.roll?.terms[0]?.options.sbtDamageDialog);
    return {flags: dialog.ctx.roll.options[q.effects]?.roll,
      configured: q.power.getFlag(q.templates, "automation").behaviors[0].system.flags};
  });
  assert.ok(templateRoll.flags.includes("trapping-ice") && templateRoll.flags.includes("shatter"));
  assert.ok(!templateRoll.flags.includes("trapping-fire") && !templateRoll.flags.includes("burning"));
  assert.ok(templateRoll.flags.includes("damage-cold") && templateRoll.flags.includes("damage-force") && !templateRoll.flags.includes("damage-fire"));
  assert.equal(templateRoll.configured, "burning, damage-force");
  await rollButton().click();
  assert.deepEqual(errors, []);
  console.log("PASS native damage and placed template damage keep separate per-cast overrides");
} catch (error) {
  console.error("Foundry page errors", errors);
  throw error;
} finally {
  await browser.close();
}
