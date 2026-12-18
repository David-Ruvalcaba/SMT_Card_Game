const stats = new Set(["hp", "mp", "magnetite"]);
const targetSides = new Set(["self", "ally", "enemy", "any"]);
const modifierDurations = new Set(["turn", "nextTurn", "nextAttack"]);

export const MAX_DECK_SIZE = 10;
export const BASIC_ATTACK = Object.freeze({
  name: "ATTACK",
  kind: "attack",
  mpCost: 0,
  target: Object.freeze({ side: "enemy", count: 1 }),
});

export function summonCost(incoming, outgoing) {
  return Math.max(0, incoming.magnetite - (outgoing?.definition.magnetite ?? 0));
}

export function basicAttackRange(definition) {
  const { min, max } = definition.basicAttack ?? {};
  return integer(min, 1) && integer(max, min) ? { min, max } : { min: 10, max: 10 };
}

function integer(value, minimum) {
  return Number.isSafeInteger(value) && value >= minimum;
}

export function resolveCardSkills(card, templates) {
  if (!Array.isArray(card.skills)) return card;
  const skills = card.skills.map(skill => {
    if (typeof skill !== "string") return skill;
    if (!Object.hasOwn(templates, skill) || !validSkill(templates[skill])) {
      throw new Error(`${card.name} references an unknown or invalid skill template: ${skill}.`);
    }
    return templates[skill];
  });
  return { ...card, skills };
}

export function isPlayableCard({ hp, mp, magnetite, skills }) {
  return integer(hp, 1) && integer(mp, 0) && integer(magnetite, 0) &&
    Array.isArray(skills) && skills.length === 2 && skills.every(validSkill);
}

export function validSkill(skill) {
  if (!skill || !skill.name || !integer(skill.mpCost, 0) ||
      !targetSides.has(skill.target?.side) ||
      (skill.target.count !== "all" && !integer(skill.target.count, 1)) ||
      (skill.target.side === "self" && skill.target.count !== 1)) {
    return false;
  }
  if (skill.kind === "attack") {
    return integer(skill.damage, 1);
  }
  const { effects = [], modifiers = [] } = skill;
  return skill.kind === "support" && Array.isArray(effects) && Array.isArray(modifiers) &&
    effects.length + modifiers.length > 0 && effects.every(effect =>
      stats.has(effect.stat) && Number.isSafeInteger(effect.amount) && effect.amount !== 0
    ) && modifiers.every(modifier => modifier && validModifier(modifier));
}

function validModifier({ stat, multiplier, amount, duration }) {
  if (!modifierDurations.has(duration)) return false;
  if (stat === "actions") return duration !== "nextAttack" && Number.isSafeInteger(amount) && amount !== 0;
  return (stat === "damageDealt" || (stat === "damageTaken" && duration !== "nextAttack")) &&
    Number.isFinite(multiplier) && multiplier > 0;
}

export class DuelCard {
  constructor(definition, side, state = definition) {
    if (!isPlayableCard(definition)) {
      throw new Error(`${definition.name} needs valid card stats and two skills.`);
    }
    this.definition = definition;
    this.side = side;
    this.hp = state.hp;
    this.mp = state.mp;
    this.magnetite = state.magnetite;
    this.actionsUsed = state.actionsUsed ?? 0;
    this.modifiers = (state.modifiers ?? []).map(modifier => ({ ...modifier }));
    this.instanceId = state.instanceId;
  }

  get actionsRemaining() {
    const extra = this.modifiers.filter(modifier => modifier.stat === "actions" && !modifier.pending)
      .reduce((sum, modifier) => sum + modifier.amount, 0);
    return Math.max(0, 1 + extra - this.actionsUsed);
  }

  advanceTurn() {
    this.actionsUsed = 0;
    this.modifiers = this.modifiers.filter(modifier => modifier.duration === "nextAttack" || modifier.pending);
    for (const modifier of this.modifiers) modifier.pending = false;
  }

  addModifier(modifier) {
    const pending = modifier.duration === "nextTurn";
    const existing = this.modifiers.findIndex(entry => entry.stat === modifier.stat &&
      entry.duration === modifier.duration && entry.pending === pending);
    if (existing === -1) {
      this.modifiers.push({ ...modifier, pending });
    } else {
      this.modifiers[existing] = { ...modifier, pending };
    }
  }

  #damageMultiplier(stat) {
    return this.modifiers.filter(modifier => modifier.stat === stat && !modifier.pending)
      .reduce((product, modifier) => product * modifier.multiplier, 1);
  }

  outgoingDamage(skill, baseDamage = skill.damage) {
    return baseDamage * this.#damageMultiplier("damageDealt");
  }

  damageTaken(damage) {
    return Math.round(damage * this.#damageMultiplier("damageTaken"));
  }

  spendAction(mpCost) {
    this.mp -= mpCost;
    this.actionsUsed += 1;
  }

  spendAttackModifiers() {
    this.modifiers = this.modifiers.filter(modifier => modifier.duration !== "nextAttack");
  }

  applyEffects(effects) {
    for (const { stat, amount } of effects) {
      const maximum = stat === "magnetite" ? Number.MAX_SAFE_INTEGER : this.definition[stat];
      this[stat] = Math.min(maximum, Math.max(0, this[stat] + amount));
      if (this.hp === 0) break;
    }
  }

  destroy() {
    this.hp = 0;
  }
}

export function eligibleTargets(actor, skill, cards) {
  return cards.filter(card => {
    if (card.hp === 0) return false;
    switch (skill.target.side) {
      case "self": return card === actor;
      case "ally": return card.side === actor.side;
      case "enemy": return card.side !== actor.side;
      case "any": return true;
    }
  });
}

export function demonActions(card) {
  const skills = card.definition.skills;
  return skills.some(skill => card.mp >= skill.mpCost) ? skills : [BASIC_ATTACK];
}

export function skillAvailable(actor, skill, cards) {
  return cards.includes(actor) && actor.actionsRemaining > 0 && actor.hp > 0 &&
    demonActions(actor).includes(skill) && actor.mp >= skill.mpCost &&
    eligibleTargets(actor, skill, cards).length >= (skill.target.count === "all" ? 1 : skill.target.count);
}

export function useSkill(actor, skill, targets, cards) {
  if (!skillAvailable(actor, skill, cards) || !validSkillTargets(actor, skill, targets, cards)) {
    throw new Error("That skill or target selection is unavailable.");
  }

  actor.spendAction(skill.mpCost);
  let baseDamage = skill.damage;
  if (skill === BASIC_ATTACK) {
    const { min, max } = basicAttackRange(actor.definition);
    baseDamage = min + Math.floor(Math.random() * (max - min + 1));
  }
  const results = applySkillEffects(skill, targets, skill.kind === "attack" ? actor.outgoingDamage(skill, baseDamage) : 0);
  if (skill.kind === "attack") actor.spendAttackModifiers();
  return results;
}

export function validSkillTargets(actor, skill, targets, cards) {
  const allowed = eligibleTargets(actor, skill, cards);
  const required = skill.target.count === "all" ? allowed.length : skill.target.count;
  return required > 0 && targets.length === required && new Set(targets).size === targets.length &&
    targets.every(target => allowed.includes(target));
}

export function applySkillEffects(skill, targets, attackDamage = skill.damage) {
  return targets.map(card => {
    const before = [...stats].filter(stat => Number.isFinite(card[stat])).map(stat => [stat, card[stat]]);
    const effects = skill.kind === "attack"
      ? [{ stat: "hp", amount: -card.damageTaken(attackDamage) }]
      : (skill.effects ?? []);
    card.applyEffects(effects);
    if (card.hp > 0) {
      for (const modifier of skill.modifiers ?? []) card.addModifier(modifier);
    }
    return { card, changes: before.map(([stat, value]) => ({ stat, amount: card[stat] - value })) };
  });
}
