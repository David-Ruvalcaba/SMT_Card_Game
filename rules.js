const stats = new Set(["hp", "mp", "magnetite"]);
const targetSides = new Set(["self", "ally", "enemy", "any"]);
const modifierDurations = new Set(["turn", "nextTurn", "nextAttack"]);

export function summonCost(incoming, outgoing) {
  return Math.max(0, incoming.magnetite - (outgoing?.definition.magnetite ?? 0));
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

export function createCard(definition, side) {
  const { hp, mp, magnetite } = definition;
  if (!isPlayableCard(definition)) {
    throw new Error(`${definition.name} needs valid card stats and two skills.`);
  }
  return { definition, side, hp, mp, magnetite, actionsUsed: 0, modifiers: [] };
}

function validSkill(skill) {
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

export function actionsRemaining(card) {
  const extra = card.modifiers.filter(modifier => modifier.stat === "actions" && !modifier.pending)
    .reduce((sum, modifier) => sum + modifier.amount, 0);
  return Math.max(0, 1 + extra - card.actionsUsed);
}

export function advanceCardTurn(card) {
  card.actionsUsed = 0;
  card.modifiers = card.modifiers.filter(modifier => modifier.duration === "nextAttack" || modifier.pending);
  for (const modifier of card.modifiers) modifier.pending = false;
}

function addModifier(card, modifier) {
  const pending = modifier.duration === "nextTurn";
  const existing = card.modifiers.findIndex(entry => entry.stat === modifier.stat &&
    entry.duration === modifier.duration && entry.pending === pending);
  if (existing === -1) {
    card.modifiers.push({ ...modifier, pending });
  } else {
    card.modifiers[existing] = { ...modifier, pending };
  }
}

function damageMultiplier(card, stat) {
  return card.modifiers.filter(modifier => modifier.stat === stat && !modifier.pending)
    .reduce((product, modifier) => product * modifier.multiplier, 1);
}

export function outgoingDamage(card, skill) {
  return skill.damage * damageMultiplier(card, "damageDealt");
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

export function skillAvailable(actor, skill, cards) {
  return actionsRemaining(actor) > 0 && actor.hp > 0 && actor.mp > 0 && actor.mp >= skill.mpCost &&
    eligibleTargets(actor, skill, cards).length >= (skill.target.count === "all" ? 1 : skill.target.count);
}

export function useSkill(actor, skill, targets, cards) {
  const allowed = eligibleTargets(actor, skill, cards);
  const required = skill.target.count === "all" ? allowed.length : skill.target.count;
  if (!cards.includes(actor) || !actor.definition.skills.includes(skill) ||
      !skillAvailable(actor, skill, cards) || targets.length !== required ||
      new Set(targets).size !== targets.length || targets.some(target => !allowed.includes(target))) {
    throw new Error("That skill or target selection is unavailable.");
  }

  actor.mp -= skill.mpCost;
  actor.actionsUsed += 1;
  const attacking = skill.kind === "attack";
  const attackDamage = attacking ? outgoingDamage(actor, skill) : 0;
  const results = targets.map(card => {
    const before = { hp: card.hp, mp: card.mp, magnetite: card.magnetite };
    const effects = attacking
      ? [{ stat: "hp", amount: -Math.round(attackDamage * damageMultiplier(card, "damageTaken")) }]
      : (skill.effects ?? []);
    for (const { stat, amount } of effects) {
      const maximum = stat === "magnetite" ? Number.MAX_SAFE_INTEGER : card.definition[stat];
      card[stat] = Math.min(maximum, Math.max(0, card[stat] + amount));
      if (card.hp === 0) break;
    }
    if (card.hp > 0) {
      for (const modifier of skill.modifiers ?? []) addModifier(card, modifier);
    }
    return { card, changes: [...stats].map(stat => ({ stat, amount: card[stat] - before[stat] })) };
  });
  if (attacking) actor.modifiers = actor.modifiers.filter(modifier => modifier.duration !== "nextAttack");
  return results;
}
