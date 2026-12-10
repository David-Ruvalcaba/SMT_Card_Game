const stats = new Set(["hp", "mp", "magnetite"]);
const targetSides = new Set(["self", "ally", "enemy", "any"]);

function integer(value, minimum) {
  return Number.isSafeInteger(value) && value >= minimum;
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
  return { definition, side, hp, mp, magnetite, skillUsed: false };
}

function validSkill(skill) {
  if (!skill || !skill.name || !integer(skill.mpCost, 0) ||
      !targetSides.has(skill.target?.side) || !integer(skill.target.count, 1) ||
      (skill.target.side === "self" && skill.target.count !== 1)) {
    return false;
  }
  if (skill.kind === "attack") {
    return integer(skill.damage, 1);
  }
  return skill.kind === "support" && Array.isArray(skill.effects) &&
    skill.effects.length > 0 && skill.effects.every(effect =>
      stats.has(effect.stat) && Number.isSafeInteger(effect.amount) && effect.amount !== 0
    );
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
  return !actor.skillUsed && actor.hp > 0 && actor.mp > 0 && actor.mp >= skill.mpCost &&
    eligibleTargets(actor, skill, cards).length >= skill.target.count;
}

export function useSkill(actor, skill, targets, cards) {
  const allowed = eligibleTargets(actor, skill, cards);
  if (!cards.includes(actor) || !actor.definition.skills.includes(skill) ||
      !skillAvailable(actor, skill, cards) || targets.length !== skill.target.count ||
      new Set(targets).size !== targets.length || targets.some(target => !allowed.includes(target))) {
    throw new Error("That skill or target selection is unavailable.");
  }

  actor.mp -= skill.mpCost;
  actor.skillUsed = true;
  const effects = skill.kind === "attack" ? [{ stat: "hp", amount: -skill.damage }] : skill.effects;
  return targets.map(card => {
    const before = { hp: card.hp, mp: card.mp, magnetite: card.magnetite };
    for (const { stat, amount } of effects) {
      const maximum = stat === "magnetite" ? Number.MAX_SAFE_INTEGER : card.definition[stat];
      card[stat] = Math.min(maximum, Math.max(0, card[stat] + amount));
      if (card.hp === 0) break;
    }
    return { card, changes: [...stats].map(stat => ({ stat, amount: card[stat] - before[stat] })) };
  });
}
