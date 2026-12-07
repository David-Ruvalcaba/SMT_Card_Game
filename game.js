import { createCard, eligibleTargets, skillAvailable, useSkill } from "./rules.js";

const board = document.querySelector("#board");
const hand = document.querySelector("#hand");
const enemyHand = document.querySelector("#enemy-hand");
const field = document.querySelector("#field");
const opponentSlot = document.querySelector("#opponent");
const title = document.querySelector("#action-title");
const status = document.querySelector("#status");
const actions = document.querySelector("#actions");
const reset = document.querySelector("#reset");
const endTurn = document.querySelector("#end-turn");
const turnLabel = document.querySelector("#turn");
const budget = document.querySelector("#budget");
const graveyard = document.querySelector("#graveyard");
const graveyardToggle = document.querySelector("#graveyard-toggle");
const graveyardCount = document.querySelector("#graveyard-count");
const graveyardEmpty = document.querySelector("#graveyard-empty");
const graveyardList = document.querySelector("#graveyard-list");
const inspector = document.querySelector("#card-inspector");
const inspectorTitle = document.querySelector("#inspector-title");
const inspectorType = document.querySelector("#inspector-type");
const inspectorArt = document.querySelector("#inspector-art");
const inspectorState = document.querySelector("#inspector-state");
const inspectorStats = document.querySelector("#inspector-stats");
const inspectorSkills = document.querySelector("#inspector-skills");
const labels = { hp: "HP", mp: "MP", magnetite: "Magnetite" };
const HAND_SIZE = 5;
const FIELD_SIZE = 4;

let database;
let playerHand;
let opponentHand;
let playerField;
let opponent;
let destroyedCards;
let turn;
let magnetite;
let summonCard;
let actor;
let selectedSkill;
let targets;
let feedback;
let pendingCardClick;

function drawHand(deckIds, deal, side) {
  const deck = [...deckIds];
  if (deck.length < HAND_SIZE) throw new Error("Each demo deck needs at least five cards.");
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck.slice(0, HAND_SIZE).map(id => deal(id, side));
}

function resetDuel() {
  const definitions = new Map(database.cards.map(card => [card.id, card]));
  const deal = (id, side) => {
    const definition = definitions.get(id);
    if (!definition) throw new Error(`Missing card definition for ${id}.`);
    return createCard(definition, side);
  };
  playerHand = drawHand(database.demo.playerDeck, deal, "player");
  opponentHand = drawHand(database.demo.opponentDeck, deal, "opponent");
  playerField = Array(FIELD_SIZE).fill(null);
  opponent = deal(database.demo.opponentActive, "opponent");
  destroyedCards = [];
  if (inspector.open) inspector.close();
  if (graveyard.open) graveyard.close();
  turn = 1;
  magnetite = database.demo.magnetitePerTurn;
  clearSelection();
  feedback = "";
  enemyHand.replaceChildren(...opponentHand.map(() => element("span", "card-back")));
  enemyHand.setAttribute("aria-label", `${opponentHand.length} face-down opponent cards`);
  enemyHand.setAttribute("role", "img");
  render();
  animateDeal();
}

function clearSelection() {
  summonCard = null;
  actor = null;
  selectedSkill = null;
  targets = [];
}

function animateDeal() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const slots = [...enemyHand.children, opponentSlot.firstElementChild, ...hand.children];
  slots.forEach((slot, index) => {
    const rect = slot.getBoundingClientRect();
    const x = window.innerWidth / 2 - rect.left - rect.width / 2;
    const y = window.innerHeight + 28 - rect.top - rect.height / 2;
    slot.animate([
      { transform: `translate(${x}px, ${y}px) scale(.52) rotate(${x > 0 ? -9 : 9}deg)`, opacity: 0 },
      { opacity: 1, offset: .22 },
      { transform: "translate(0, 0) scale(1) rotate(0deg)", opacity: 1 },
    ], { delay: index * 45, duration: 490, easing: "cubic-bezier(.22,.72,.25,1)", fill: "backwards" });
  });
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function statMeter(card, stat) {
  const row = element("span", `stat ${stat}`);
  const value = card[stat];
  const maximum = card.definition[stat];
  const track = element("span", "track");
  const fill = element("span", "fill");
  fill.style.width = `${maximum ? (value / maximum) * 100 : 0}%`;
  track.append(fill);
  row.append(element("span", "stat-label", labels[stat]), track,
    element("span", "stat-value", `${value} / ${maximum}`));
  return row;
}

function applyFamilyColor(node, card) {
  const familyColor = database.typeColors?.[card.definition.type];
  if (familyColor && CSS.supports("color", familyColor)) {
    node.style.setProperty("--accent", familyColor);
  } else {
    node.style.removeProperty("--accent");
  }
}

function cancelCardClick() {
  clearTimeout(pendingCardClick);
}

function bindInspection(node, card, onClick) {
  const inspect = event => {
    event.preventDefault();
    openInspector(card);
  };
  node.addEventListener("dblclick", inspect);
  node.addEventListener("contextmenu", inspect);
  node.addEventListener("keydown", event => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10") ||
        (!onClick && (event.key === "Enter" || event.key === " "))) {
      inspect(event);
    }
  });
  if (!onClick) {
    node.tabIndex = 0;
    node.setAttribute("role", "button");
    node.setAttribute("aria-label", `Inspect ${card.definition.name}`);
    return;
  }
  node.addEventListener("click", event => {
    cancelCardClick();
    if (event.detail === 0 || event.pointerType === "touch") {
      onClick();
    } else if (event.detail === 1) {
      pendingCardClick = setTimeout(onClick, 450);
    }
  });
}

function openInspector(card) {
  cancelCardClick();
  applyFamilyColor(inspector, card);
  const { definition } = card;
  inspectorTitle.textContent = definition.name;
  inspectorType.textContent = definition.type;
  inspectorArt.src = definition.image;
  inspectorArt.alt = `${definition.name} portrait`;
  inspectorState.textContent = card.hp === 0 ? "In graveyard" :
    playerHand.includes(card) ? "In hand" : card.skillUsed ? "Active · Skill used this turn" : "Active";
  inspectorStats.replaceChildren(statMeter(card, "hp"), statMeter(card, "mp"),
    element("p", "inspector-cost", `Summon cost · ${card.magnetite} Magnetite`));
  inspectorSkills.replaceChildren(...definition.skills.map(skill => {
    const entry = element("div", "inspector-skill");
    entry.append(...skillSummary(skill));
    return entry;
  }));
  if (!inspector.open) inspector.showModal();
}

function cardView(card, canTarget, onClick, showCost = false) {
  const { definition, side } = card;
  const slot = element("div", `slot ${side}`);
  applyFamilyColor(slot, card);
  const button = element("button", "card");
  button.type = "button";
  button.disabled = card.hp === 0 || !onClick;
  button.classList.toggle("targetable", canTarget);
  button.classList.toggle("selected", targets.includes(card));
  button.classList.toggle("acting", card === actor || card === summonCard);
  button.classList.toggle("destroyed", card.hp === 0);
  button.classList.toggle("exhausted", card.skillUsed);
  button.dataset.side = side;
  if (button.disabled) {
    slot.classList.add("inspect-only");
    bindInspection(slot, card);
  } else {
    bindInspection(button, card, onClick);
  }

  const portrait = element("span", "portrait");
  const image = element("img", "art");
  image.alt = "";
  image.src = definition.image;
  portrait.append(image);
  if (card.hp === 0) portrait.append(element("span", "destroyed-label", "Destroyed"));
  if (canTarget) portrait.append(element("span", "target-label", targets.includes(card) ? "Selected" : "Select target"));
  if (card.skillUsed && !canTarget && card.hp > 0) {
    portrait.append(element("span", "exhausted-label", "Skill used"));
  }

  const face = element("span", "face");
  const heading = element("span", "card-heading");
  const identity = element("span", "identity");
  identity.append(element("span", "type", definition.type), element("span", "name", definition.name));
  if (showCost) {
    const cost = element("span", "cost");
    cost.append(element("span", "cost-value", String(card.magnetite)), element("span", "cost-label", "Magnetite"));
    portrait.append(cost);
  }
  heading.append(identity);
  face.append(heading, statMeter(card, "hp"), statMeter(card, "mp"));
  button.append(portrait, face);
  slot.append(button);
  return slot;
}

function actionButton(text, handler, className = "quiet") {
  const button = element("button", className, text);
  button.type = "button";
  button.addEventListener("click", handler);
  return button;
}

function effectText(skill) {
  const { side, count } = skill.target;
  const target = side === "self" ? "Self" :
    `${count} ${side === "any" ? "" : side + " "}target${count === 1 ? "" : "s"}`;
  if (skill.kind === "attack") return `${skill.damage} HP damage · ${target}`;
  return `${skill.effects.map(({ stat, amount }) => `${amount > 0 ? "+" : ""}${amount} ${labels[stat]}`).join(", ")} · ${target}`;
}

function skillSummary(skill) {
  return [
    element("span", "skill-meta", `${skill.kind} · ${skill.mpCost} MP`),
    element("strong", "skill-name", skill.name),
    element("span", "skill-effect", effectText(skill)),
  ];
}

function chooseTarget(card) {
  if (targets.includes(card)) {
    targets = targets.filter(target => target !== card);
  } else {
    targets.push(card);
  }
  if (targets.length === selectedSkill.target.count) {
    const used = selectedSkill;
    const results = useSkill(actor, used, targets, activeCards());
    const descriptions = results.map(({ card: target, changes }) => {
      const delta = changes.filter(change => change.amount).map(({ stat, amount }) =>
        `${amount > 0 ? "+" : "−"}${Math.abs(amount)} ${labels[stat]}`).join(", ");
      return `${target.definition.name} ${delta || "unchanged"}${target.hp === 0 ? " (destroyed)" : ""}`;
    });
    feedback = `${actor.definition.name} used ${used.name}. ${descriptions.join(" · ")}.`;
    moveDestroyedCards();
    clearSelection();
  }
  render();
  if (!selectedSkill) {
    (field.querySelector('.card:not(:disabled)') || (endTurn.disabled ? graveyardToggle : endTurn))
      .focus({ preventScroll: true });
  }
}

function activeCards() {
  return [...playerField, opponent].filter(Boolean);
}

function moveDestroyedCards() {
  playerField = playerField.map(card => {
    if (card?.hp !== 0) return card;
    destroyedCards.push(card);
    return null;
  });
  if (opponent?.hp === 0) {
    destroyedCards.push(opponent);
    opponent = null;
  }
}

function openGraveyard() {
  graveyardEmpty.hidden = destroyedCards.length > 0;
  graveyardList.replaceChildren(...destroyedCards.map(card => {
    const entry = element("li", "graveyard-entry");
    const portrait = element("img", "graveyard-portrait");
    portrait.alt = "";
    portrait.src = card.definition.image;
    const details = element("div", "graveyard-details");
    const owner = card.side === "player" ? "Player" : "Opponent";
    details.append(element("strong", "", card.definition.name),
      element("span", "", `${owner} · ${card.definition.type}`));
    const inspect = element("button", "graveyard-card");
    inspect.type = "button";
    inspect.append(portrait, details);
    inspect.addEventListener("click", () => openInspector(card));
    inspect.addEventListener("contextmenu", event => {
      event.preventDefault();
      openInspector(card);
    });
    entry.append(inspect);
    return entry;
  }));
  graveyard.showModal();
}

function selectSummon(card) {
  const wasSelected = summonCard === card;
  clearSelection();
  if (wasSelected) {
    feedback = "";
  } else if (card.magnetite > magnetite) {
    feedback = `${card.definition.name} costs ${card.magnetite} Magnetite. You have ${magnetite} left this turn.`;
  } else if (playerField.every(Boolean)) {
    feedback = "All four active slots are occupied.";
  } else {
    summonCard = card;
    feedback = "";
  }
  render();
}

function summonTo(index) {
  if (!summonCard || playerField[index] || summonCard.magnetite > magnetite) return;
  const card = summonCard;
  playerField[index] = card;
  playerHand = playerHand.filter(entry => entry !== card);
  magnetite -= card.magnetite;
  feedback = `${card.definition.name} summoned for ${card.magnetite} Magnetite.`;
  clearSelection();
  render();
  field.children[index].querySelector(".card")?.focus({ preventScroll: true });
}

function render() {
  cancelCardClick();
  const cards = activeCards();
  const playerAlive = playerHand.length > 0 || playerField.some(Boolean);
  const ended = !playerAlive || !opponent;
  const eligible = selectedSkill ? eligibleTargets(actor, selectedSkill, cards) : [];
  const renderCard = card => {
    const canTarget = !ended && eligible.includes(card);
    const onClick = canTarget ? () => chooseTarget(card) : null;
    if (!selectedSkill && !ended && card.side === "player" && !summonCard && !card.skillUsed) {
      return cardView(card, false, () => {
        actor = card;
        render();
      });
    }
    return cardView(card, canTarget, onClick);
  };
  turnLabel.textContent = `Turn ${turn}`;
  budget.textContent = `${magnetite} / ${database.demo.magnetitePerTurn} Magnetite`;
  endTurn.disabled = ended;
  graveyardCount.textContent = destroyedCards.length;
  hand.replaceChildren(...playerHand.map(card =>
    cardView(card, false, ended || selectedSkill ? null : () => selectSummon(card), true)));
  field.replaceChildren(...playerField.map((card, index) => {
    if (card) return renderCard(card);
    const empty = actionButton(summonCard ? "Summon here" : "Empty slot", () => summonTo(index), "empty-slot");
    empty.disabled = !summonCard;
    empty.setAttribute("aria-label", `${empty.textContent} ${index + 1}`);
    return empty;
  }));
  opponentSlot.replaceChildren(opponent ? renderCard(opponent) : element("div", "empty-slot vacant-slot", "Empty slot"));
  actions.replaceChildren();

  if (ended) {
    title.textContent = playerAlive ? "Victory" : opponent ? "Defeat" : "Draw";
    status.textContent = feedback;
  } else if (summonCard) {
    title.textContent = `Summon ${summonCard.definition.name}`;
    status.textContent = `Choose an empty slot. Cost: ${summonCard.magnetite} Magnetite.`;
    actions.append(actionButton("Cancel", () => {
      clearSelection();
      render();
      hand.querySelector(".card:not(:disabled)")?.focus({ preventScroll: true });
    }));
    field.querySelector(".empty-slot:not(:disabled)")?.focus({ preventScroll: true });
  } else if (selectedSkill) {
    title.textContent = `Target ${selectedSkill.name}`;
    const remaining = selectedSkill.target.count - targets.length;
    status.textContent = `Select ${remaining} highlighted card${remaining === 1 ? "" : "s"}.`;
    actions.append(actionButton("Back to skills", () => {
      selectedSkill = null;
      targets = [];
      render();
    }));
    board.querySelector(".targetable")?.focus({ preventScroll: true });
  } else if (actor) {
    title.textContent = "Choose a skill";
    status.textContent = `${actor.definition.name} has ${actor.mp} MP available.`;
    for (const skill of actor.definition.skills) {
      const button = actionButton("", () => {
        selectedSkill = skill;
        render();
      }, "skill");
      button.disabled = !skillAvailable(actor, skill, cards);
      button.append(...skillSummary(skill));
      actions.append(button);
    }
    actions.append(actionButton("Cancel", () => {
      clearSelection();
      render();
      field.querySelector(".card:not(:disabled)")?.focus({ preventScroll: true });
    }));
    (actions.querySelector(".skill:not(:disabled)") || actions.lastElementChild).focus({ preventScroll: true });
  } else {
    title.textContent = "Choose your move";
    status.textContent = feedback || "Select a card in your hand to summon it, or select an active demon to use a skill.";
  }
}

try {
  const response = await fetch("./cards.json");
  if (!response.ok) throw new Error(`Card database returned HTTP ${response.status}.`);
  database = await response.json();
  if (!Number.isSafeInteger(database.demo.magnetitePerTurn) || database.demo.magnetitePerTurn < 0) {
    throw new Error("Turn Magnetite must be a nonnegative integer.");
  }
  resetDuel();
  reset.disabled = false;
  graveyardToggle.disabled = false;
  reset.addEventListener("click", resetDuel);
  graveyardToggle.addEventListener("click", openGraveyard);
  endTurn.addEventListener("click", () => {
    turn += 1;
    magnetite = database.demo.magnetitePerTurn;
    for (const card of activeCards()) card.skillUsed = false;
    clearSelection();
    feedback = "Magnetite and skill availability refreshed.";
    render();
  });
} catch (error) {
  title.textContent = "Could not load the duel";
  status.textContent = location.protocol === "file:" ?
    "Open the game through a local HTTP server so the browser can load cards.json." : error.message;
}
