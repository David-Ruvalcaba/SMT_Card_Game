import { BASIC_ATTACK, DuelCard, isPlayableCard, MAX_DECK_SIZE, summonCost, useSkill } from "./rules.js";

export const HAND_SIZE = 5;
export const FIELD_SIZE = 4;

export function shuffleDeck(ids) {
  const deck = [...ids];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function onlineDeckError(ids, definitions) {
  if (!Array.isArray(ids) || ids.length < HAND_SIZE || ids.length > MAX_DECK_SIZE) {
    return `An online deck needs ${HAND_SIZE}–${MAX_DECK_SIZE} cards.`;
  }
  const counts = new Map();
  for (const id of ids) {
    const card = definitions.get(id);
    if (!card || !isPlayableCard(card)) return "Online decks need cards with complete stats and two skills.";
    const count = (counts.get(id) ?? 0) + 1;
    if (count > 3) return "Online decks allow up to three copies of each card.";
    counts.set(id, count);
  }
  return "";
}

export function createOnlineDuel(definitions, decks, magnetitePerTurn) {
  const sides = ["host", "guest"];
  const players = Object.fromEntries(sides.map(side => {
    const problem = onlineDeckError(decks[side], definitions);
    if (problem) throw new Error(problem);
    const deck = shuffleDeck(decks[side]).map((id, index) =>
      Object.assign(new DuelCard(definitions.get(id), side), { instanceId: `${side}-${index}` }));
    return [side, {
      deck, hand: deck.splice(0, HAND_SIZE), field: Array(FIELD_SIZE).fill(null),
      graveyard: [], magnetite: side === "host" ? magnetitePerTurn : 0,
    }];
  }));
  let revision = 0;
  let turn = 1;
  let current = "host";
  let winner;
  let notice = "The first turn has started.";

  function activeCards() {
    return sides.flatMap(side => players[side].field.filter(Boolean));
  }

  function apply(side, action) {
    if (!sides.includes(side) || side !== current || winner !== undefined) {
      throw new Error("You cannot act right now.");
    }
    if (!action || action.revision !== revision) throw new Error("That action is out of date.");
    const player = players[side];
    switch (action.type) {
      case "PLAY_CARD": {
        const index = player.hand.findIndex(card => card.instanceId === action.card);
        const card = player.hand[index];
        if (!Number.isInteger(action.slot) || action.slot < 0 || action.slot >= FIELD_SIZE ||
            !card || summonCost(card, player.field[action.slot]) > player.magnetite) {
          throw new Error("The card cannot be summoned to that slot.");
        }
        const replaced = player.field[action.slot];
        const cost = summonCost(card, replaced);
        if (replaced) {
          replaced.destroy();
          player.graveyard.push(replaced);
        }
        player.hand.splice(index, 1);
        player.field[action.slot] = card;
        player.magnetite -= cost;
        notice = replaced ? `${card.definition.name} replaced ${replaced.definition.name} for ${cost} Magnetite.` :
          `${card.definition.name} was summoned.`;
        break;
      }
      case "USE_SKILL": {
        const actor = player.field.find(card => card?.instanceId === action.card);
        const skill = action.skill === "basicAttack" ? BASIC_ATTACK :
          Number.isInteger(action.skill) ? actor?.definition.skills[action.skill] : null;
        if (!actor || !skill || !Array.isArray(action.targets) || action.targets.length > FIELD_SIZE * 2) {
          throw new Error("Invalid skill or targets.");
        }
        const active = activeCards();
        const chosen = action.targets.map(id => active.find(card => card.instanceId === id));
        useSkill(actor, skill, chosen, active);
        notice = `${actor.definition.name} used ${skill.name} on ${chosen.map(card => card.definition.name).join(", ")}.`;
        for (const slot of Object.values(players)) {
          slot.field = slot.field.map(card => {
            if (card?.hp !== 0) return card;
            slot.graveyard.push(card);
            return null;
          });
        }
        const survivors = sides.filter(key => {
          const entry = players[key];
          return entry.hand.length || entry.deck.length || entry.field.some(Boolean);
        });
        if (survivors.length < 2) winner = survivors[0] ?? null;
        break;
      }
      case "END_TURN": {
        current = sides.find(key => key !== side);
        turn += 1;
        for (const card of activeCards()) card.advanceTurn();
        const next = players[current];
        next.magnetite = magnetitePerTurn;
        if (next.deck.length) next.hand.push(next.deck.shift());
        notice = "The next turn has started.";
        break;
      }
      default:
        throw new Error("Unknown action.");
    }
    revision += 1;
  }

  function snapshot(viewer) {
    const cardView = card => card && ({
      id: card.definition.id, instanceId: card.instanceId, hp: card.hp, mp: card.mp,
      magnetite: card.magnetite, actionsUsed: card.actionsUsed,
      modifiers: card.modifiers.map(modifier => ({ ...modifier })),
    });
    const playerView = (side, showHand) => {
      const player = players[side];
      return {
        handCount: player.hand.length, deckCount: player.deck.length, magnetite: player.magnetite,
        field: player.field.map(cardView), graveyard: player.graveyard.map(cardView),
        ...(showHand ? { hand: player.hand.map(cardView) } : {}),
      };
    };
    return {
      revision, turn, notice,
      yours: playerView(viewer, true),
      opponent: playerView(sides.find(side => side !== viewer), false),
      canAct: current === viewer && winner === undefined,
      outcome: winner === undefined ? null : winner === null ? "Draw" : winner === viewer ? "Victory" : "Defeat",
    };
  }
  return { apply, snapshot };
}
