import { applySkillEffects, eligibleTargets, validSkill, validSkillTargets } from "./rules.js";

export class Protagonist {
  #abilityUsed = false;

  static parseDefinition(definition) {
    const { name, image, hp, magnetitePerTurn, abilities, musicPlaylist } = definition;
    if (!name || !image || !Number.isSafeInteger(hp) || hp < 1 ||
        !Number.isSafeInteger(magnetitePerTurn) || magnetitePerTurn < 0 ||
        !Array.isArray(abilities) || !abilities.length) {
      throw new Error("Each protagonist needs a name, portrait, positive HP, Magnetite generation, and abilities.");
    }
    const checked = abilities.map(ability => {
      const skill = { ...ability, mpCost: 0 };
      if (!validSkill(skill) || (skill.target.side === "self" &&
          (skill.kind !== "support" || skill.modifiers?.length || skill.effects.some(effect => effect.stat !== "hp")))) {
        throw new Error(`${name} has an invalid ability.`);
      }
      return skill;
    });
    return { name, image, hp, magnetitePerTurn, abilities: checked, musicPlaylist };
  }

  constructor(definition, deck) {
    this.definition = definition;
    this.deck = Object.freeze([...deck]);
    this.hp = definition.hp;
    this.side = "player";
  }

  get defeated() {
    return this.hp === 0;
  }

  get canUseAbility() {
    return !this.defeated && !this.#abilityUsed;
  }

  advanceTurn() {
    this.#abilityUsed = false;
    return this.definition.magnetitePerTurn;
  }

  applyEffects(effects) {
    for (const { amount } of effects) {
      this.hp = Math.min(this.definition.hp, Math.max(0, this.hp + amount));
      if (this.defeated) break;
    }
  }

  targetsFor(ability, cards) {
    return eligibleTargets(this, ability, ability.target.side === "self" ? [this] : cards);
  }

  abilityAvailable(ability, cards) {
    return this.canUseAbility && this.definition.abilities.includes(ability) &&
      this.targetsFor(ability, cards).length >= (ability.target.count === "all" ? 1 : ability.target.count);
  }

  useAbility(ability, targets, cards) {
    if (!this.abilityAvailable(ability, cards) ||
        !validSkillTargets(this, ability, targets, ability.target.side === "self" ? [this] : cards)) {
      throw new Error("That protagonist ability or target selection is unavailable.");
    }
    this.#abilityUsed = true;
    return applySkillEffects(ability, targets);
  }
}
