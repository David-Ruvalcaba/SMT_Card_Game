import { BASIC_ATTACK, basicAttackRange, demonActions, eligibleTargets, skillAvailable, useSkill } from "./rules.js";

export class SoloOpponent {
  *summon(hand, field, magnetite) {
    for (const [slot, occupant] of field.entries()) {
      if (occupant) continue;
      const affordable = hand.filter(card => card.magnetite <= magnetite)
        .sort((a, b) => a.magnetite - b.magnetite)[0];
      if (!affordable) break;
      magnetite -= affordable.magnetite;
      field[slot] = affordable;
      hand.splice(hand.indexOf(affordable), 1);
      yield affordable;
    }
  }

  *takeTurn({ hand, field, playerField, magnetite, protagonist }) {
    const guarded = playerField.some(Boolean);
    for (const demon of field.filter(Boolean)) demon.advanceTurn();
    for (const demon of this.summon(hand, field, magnetite)) {
      yield { summoned: demon, message: `Summoned ${demon.definition.name}.` };
    }

    for (const demon of field.filter(Boolean)) {
      const actions = demon.actionsRemaining;
      for (let action = 0; action < actions && demon.hp > 0; action++) {
        const cards = [...field, ...playerField].filter(card => card?.hp > 0);
        const move = this.#pickSkill(demon, cards);
        if (!move) break;
        const results = useSkill(demon, move.skill, move.targets, cards);
        yield {
          actor: demon, kind: move.skill.kind, results,
          message: `${demon.definition.name} used ${move.skill.name} on ${move.targets.map(card => card.definition.name).join(", ")}.`,
        };
      }
    }
    // Preserve the demo's single direct strike on turns that began unguarded.
    if (!guarded) {
      const attacker = field.find(demon => demon?.hp > 0 && demon.definition.skills.some(skill => skill.kind === "attack"));
      const attack = attacker?.definition.skills.find(skill => skill.kind === "attack");
      if (attack) {
        const before = protagonist.hp;
        protagonist.applyEffects([{ stat: "hp", amount: -attack.damage }]);
        yield {
          actor: attacker, kind: "attack",
          results: [{ card: protagonist, changes: [{ stat: "hp", amount: protagonist.hp - before }] }],
          message: `${attacker.definition.name} dealt ${before - protagonist.hp} damage to ${protagonist.definition.name}.`,
        };
      }
    }
  }

  #pickSkill(demon, cards) {
    const candidates = [];
    for (const skill of demonActions(demon)) {
      if (!skillAvailable(demon, skill, cards)) continue;
      const healing = (skill.effects ?? []).reduce((total, effect) =>
        effect.stat === "hp" && effect.amount > 0 ? total + effect.amount : total, 0);
      const attack = skill.kind === "attack";
      if (!attack && !healing) continue;
      let baseDamage = skill.damage;
      if (skill === BASIC_ATTACK) {
        const { min, max } = basicAttackRange(demon.definition);
        baseDamage = min + (max - min) / 2;
      }
      const targets = eligibleTargets(demon, skill, cards);
      const score = target => {
        if (attack && target.side !== demon.side) {
          const damage = target.damageTaken(demon.outgoingDamage(skill, baseDamage));
          const nearDeath = target.hp <= damage || target.hp <= target.definition.hp / 4;
          return (nearDeath ? 1000 : 1) + Math.min(damage, target.hp);
        }
        if (!attack && target.side === demon.side) {
          return Math.min(healing, target.definition.hp - target.hp) * 10;
        }
        return -Infinity;
      };
      const chosen = skill.target.count === "all" ? targets :
        [...targets].sort((a, b) => score(b) - score(a)).slice(0, skill.target.count);
      const priority = chosen.reduce((sum, target) => sum + score(target), 0);
      if (priority > 0) candidates.push({ skill, targets: chosen, priority, healing: !attack });
    }
    return candidates.sort((a, b) => Number(b.healing) - Number(a.healing) || b.priority - a.priority)[0];
  }
}
