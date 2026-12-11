import { actionsRemaining, advanceCardTurn, createCard, eligibleTargets, isPlayableCard, outgoingDamage, resolveCardSkills, skillAvailable, summonCost, useSkill } from "./rules.js";
import { setupDeckBuilder } from "./deck-builder.js";
import { FIELD_SIZE, HAND_SIZE, shuffleDeck } from "./online-duel.js";
import { setupOnlineMenu } from "./online-menu.js";

const board = document.querySelector("#board");
const hand = document.querySelector("#hand");
const handCardPreview = document.querySelector("#hand-card-preview");
const drawCount = document.querySelector("#draw-count");
const drawDeck = document.querySelector("#draw-deck");
const opponentDeck = document.querySelector("#opponent-deck");
const opponentDrawCount = document.querySelector("#opponent-draw-count");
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
const graveyardTitle = document.querySelector("#graveyard-title");
const graveyardSlots = {
  player: document.querySelector("#player-graveyard"),
  opponent: document.querySelector("#opponent-graveyard"),
};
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

let database;
let matchDeck;
let drawPile;
let playerHand;
let opponentHand;
let opponentDrawPile;
let playerField;
let opponent;
let destroyedCards;
let turn;
let magnetite;
let summonCard;
let previewCard;
let actor;
let selectedSkill;
let targets;
let feedback;
let pendingCardClick;
let handDrag;
let suppressDragClick = false;
let definitions;
let deckMenu;
let onlineMenu;
let onlineSnapshot;
let onlineOpponentField = [];
let onlinePending = false;
let onlineDisconnected = false;

function resetDuel() {
  if (matchDeck.length < HAND_SIZE || database.demo.opponentDeck.length < HAND_SIZE) {
    throw new Error("Each demo deck needs at least five cards.");
  }
  onlineSnapshot = null;
  onlinePending = false;
  onlineDisconnected = false;
  board.classList.remove("online-board");
  const deal = (id, side) => {
    const definition = definitions.get(id);
    if (!definition) throw new Error(`Missing card definition for ${id}.`);
    if (side === "player" && !isPlayableCard(definition)) {
      const { hp, mp, magnetite } = definition;
      return { definition, side, hp, mp, magnetite };
    }
    return createCard(definition, side);
  };
  drawPile = shuffleDeck(matchDeck).map(id => deal(id, "player"));
  playerHand = drawPile.splice(0, HAND_SIZE);
  opponentDrawPile = shuffleDeck(database.demo.opponentDeck);
  opponentHand = opponentDrawPile.splice(0, HAND_SIZE).map(id => deal(id, "opponent"));
  playerField = Array(FIELD_SIZE).fill(null);
  opponent = deal(database.demo.opponentActive, "opponent");
  destroyedCards = { player: [], opponent: [] };
  if (inspector.open) inspector.close();
  if (graveyard.open) graveyard.close();
  turn = 1;
  magnetite = database.demo.magnetitePerTurn;
  clearSelection();
  feedback = "";
  renderEnemyHand();
  render();
  hand.scrollLeft = 0;
  animateDeal();
}

function renderEnemyHand() {
  enemyHand.replaceChildren(...opponentHand.map(() => element("span", "card-back")));
  enemyHand.setAttribute("aria-label", `${opponentHand.length} face-down opponent cards`);
  enemyHand.setAttribute("role", "img");
}

function applyOnlineState(state) {
  const opening = !onlineSnapshot;
  onlineSnapshot = state;
  onlinePending = false;
  onlineDisconnected = false;
  const hydrate = (cards, side) => cards.map(card => card && ({
    ...card, side, definition: definitions.get(card.id),
  }));
  playerHand = hydrate(state.yours.hand, "player");
  playerField = hydrate(state.yours.field, "player");
  onlineOpponentField = hydrate(state.opponent.field, "opponent");
  opponentHand = Array(state.opponent.handCount).fill(null);
  opponentDrawPile = Array(state.opponent.deckCount).fill(null);
  drawPile = Array(state.yours.deckCount).fill(null);
  destroyedCards = {
    player: hydrate(state.yours.graveyard, "player"),
    opponent: hydrate(state.opponent.graveyard, "opponent"),
  };
  turn = state.turn;
  magnetite = state.yours.magnetite;
  feedback = state.notice;
  clearSelection();
  board.classList.add("online-board");
  renderEnemyHand();
  render();
  if (opening) animateDeal();
}

function clearSelection() {
  summonCard = null;
  previewCard = null;
  actor = null;
  selectedSkill = null;
  targets = [];
}

function animateDeal() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const slots = [...enemyHand.children, ...opponentSlot.children, ...hand.children];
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
    if (event.type === "contextmenu" && handDrag?.card === card && !handDrag.preview) {
      clearTimeout(handDrag.holdTimer);
      handDrag.held = true;
    }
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

function openInspector(card, library = false) {
  cancelCardClick();
  document.querySelector("#inspector-deck-controls").hidden = true;
  applyFamilyColor(inspector, card);
  const { definition } = card;
  inspectorTitle.textContent = definition.name;
  inspectorType.textContent = definition.type;
  inspectorArt.src = definition.image;
  inspectorArt.alt = `${definition.name} portrait`;
  inspectorState.textContent = library ? "Card Library" : card.hp === 0 ? "In graveyard" :
    playerHand.includes(card) ? "In hand" : `Active · ${actionsRemaining(card)} actions left`;
  document.querySelector("#inspector-description-section").hidden = !definition.description;
  document.querySelector("#inspector-description").textContent = definition.description ?? "";
  const loreSource = database.referenceSources?.demonLore?.[definition.id];
  const loreLink = document.querySelector("#inspector-lore-source");
  loreLink.hidden = !loreSource?.startsWith("https://");
  if (!loreLink.hidden) loreLink.href = loreSource;
  const compendiumSkills = definition.smt4Skills ?? [];
  document.querySelector("#inspector-compendium").hidden = !compendiumSkills.length;
  document.querySelector("#inspector-compendium-skills").textContent = compendiumSkills.join(", ");
  inspectorStats.replaceChildren(...["hp", "mp"].map(stat => card[stat] == null
    ? element("p", "skill-effect", `${labels[stat]} · Pending`)
    : statMeter(card, stat)),
    element("p", "inspector-cost", card.magnetite == null
      ? "Summon cost · Pending" : `Summon cost · ${card.magnetite} Magnetite`));
  if (!library && card.hp > 0 && card.modifiers?.length) {
    inspectorStats.append(element("p", "skill-effect", card.modifiers.map(modifierText).join(" · ")));
  }
  inspectorSkills.replaceChildren(...(definition.skills ?? []).filter(Boolean).map(skill => {
    const entry = element("div", "inspector-skill");
    entry.append(...skillSummary(skill, !library && !playerHand.includes(card) && card.hp > 0 ? card : null));
    return entry;
  }));
  if (!inspectorSkills.childElementCount) {
    inspectorSkills.append(element("p", "skill-effect", "Skills pending."));
  }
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
  button.classList.toggle("acting", card === actor || card === previewCard);
  button.classList.toggle("destroyed", card.hp === 0);
  const remaining = showCost ? 0 : actionsRemaining(card);
  const exhausted = !showCost && remaining === 0;
  button.classList.toggle("exhausted", exhausted);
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
  image.draggable = false;
  portrait.append(image);
  if (card.hp === 0) portrait.append(element("span", "destroyed-label", "Destroyed"));
  if (canTarget) portrait.append(element("span", "target-label", targets.includes(card) ? "Selected" : "Select target"));
  if (exhausted && !canTarget && card.hp > 0) {
    portrait.append(element("span", "exhausted-label", card.actionsUsed > 1 ? "Skills used" : "Skill used"));
  }

  const face = element("span", "face");
  const heading = element("span", "card-heading");
  const identity = element("span", "identity");
  identity.append(element("span", "type", definition.type), element("span", "name", definition.name));
  if (showCost) {
    const cost = element("span", "cost");
    cost.append(element("span", "cost-value", card.magnetite == null ? "—" : String(card.magnetite)),
      element("span", "cost-label", "Magnetite"));
    portrait.append(cost);
  }
  heading.append(identity);
  face.append(heading);
  if (isPlayableCard(definition)) {
    face.append(statMeter(card, "hp"), statMeter(card, "mp"));
  } else {
    face.append(element("span", "skill-effect", "Stats pending"));
  }
  if (definition.description) {
    face.append(element("span", "card-description", definition.description));
  }
  button.append(portrait, face);
  if (!showCost) {
    if (card.modifiers.length) button.append(effectIcons(card.modifiers));
    if (remaining > 0) {
      const pips = element("span", "action-pips");
      pips.setAttribute("role", "img");
      pips.setAttribute("aria-label", `${remaining} action${remaining === 1 ? "" : "s"} left`);
      for (let i = 0; i < remaining; i++) pips.append(element("span", "action-diamond"));
      button.append(pips);
    }
  }
  slot.append(button);
  return slot;
}

function effectIcons(modifiers) {
  const icons = element("span", "effect-icons");
  for (const modifier of modifiers) {
    const { stat, multiplier, amount } = modifier;
    let icon;
    if (stat === "actions") {
      icon = element("span", `effect-icon effect-action${amount < 0 ? " detrimental" : ""}`, amount < 0 ? "−" : "+");
    } else {
      const sword = stat === "damageDealt";
      const broken = sword ? multiplier < 1 : multiplier > 1;
      icon = element("span", `effect-icon ${sword ? "attack-sword" : "defense-shield"}${broken ? " broken" : ""}`);
    }
    icon.title = modifierText(modifier);
    icon.setAttribute("role", "img");
    icon.setAttribute("aria-label", icon.title);
    icons.append(icon);
  }
  return icons;
}

function actionButton(text, handler, className = "quiet") {
  const button = element("button", className, text);
  button.type = "button";
  button.addEventListener("click", handler);
  return button;
}

function targetText({ side, count }) {
  return side === "self" ? "Self" :
    count === "all" ? (side === "any" ? "All active cards" : `All active ${side === "ally" ? "allies" : "enemies"}`) :
      `${count} ${side === "any" ? "" : side + " "}target${count === 1 ? "" : "s"}`;
}

function effectText(skill) {
  const target = targetText(skill.target);
  if (skill.kind === "attack") return `${skill.damage} HP damage · ${target}`;
  const statEffects = (skill.effects ?? []).map(({ stat, amount }) => `${amount > 0 ? "+" : ""}${amount} ${labels[stat]}`);
  const modifiers = (skill.modifiers ?? []).map(modifierText);
  return `${[...statEffects, ...modifiers].join(", ")} · ${target}`;
}

function modifierText({ stat, multiplier, amount, duration, pending }) {
  const timing = duration === "nextAttack" ? "on next attack" :
    duration === "nextTurn" && pending !== false ? "next turn" : "this turn";
  if (stat === "actions") {
    return `${amount > 0 ? "+" : "−"}${Math.abs(amount)} action${Math.abs(amount) === 1 ? "" : "s"} ${timing}`;
  }
  const direction = stat === "damageDealt" ? "dealt" : "taken";
  return `${multiplier}× damage ${direction} ${timing}`;
}

function skillSummary(skill, card) {
  const effect = element("span", "skill-effect", effectText(skill));
  if (card && skill.kind === "attack") {
    const damage = Math.round(outgoingDamage(card, skill));
    if (damage !== skill.damage) {
      effect.replaceChildren(`(${skill.damage}) `, element("strong", damage > skill.damage ? "buffed-damage" : "", String(damage)),
        ` HP damage · ${targetText(skill.target)}`);
    }
  }
  return [
    element("span", "skill-meta", `${skill.kind} · ${skill.mpCost} MP`),
    element("strong", "skill-name", skill.name),
    effect,
  ];
}

function chooseTarget(card) {
  if (targets.includes(card)) {
    targets = targets.filter(target => target !== card);
  } else {
    targets.push(card);
  }
  if (targets.length === selectedSkill.target.count) {
    resolveSkill(targets);
  } else {
    render();
  }
}

function resolveSkill(chosenTargets) {
  const used = selectedSkill;
  if (onlineSnapshot) {
    onlineMenu.submit({ type: "USE_SKILL", card: actor.instanceId, skill: actor.definition.skills.indexOf(used),
      targets: chosenTargets.map(card => card.instanceId) });
    return;
  }
  const results = useSkill(actor, used, chosenTargets, activeCards());
  const descriptions = results.map(({ card: target, changes }) => {
    const delta = changes.filter(change => change.amount).map(({ stat, amount }) =>
      `${amount > 0 ? "+" : "−"}${Math.abs(amount)} ${labels[stat]}`).join(", ");
    const result = delta || (used.modifiers?.length ? "" : "unchanged");
    return [target.definition.name, result, target.hp === 0 ? "(destroyed)" : ""].filter(Boolean).join(" ");
  });
  feedback = `${actor.definition.name} used ${used.name}. ${descriptions.join(" · ")}.`;
  moveDestroyedCards();
  clearSelection();
  render();
  (field.querySelector('.card:not(:disabled)') || (endTurn.disabled ? graveyardSlots.opponent : endTurn))
    .focus({ preventScroll: true });
}

function activeCards() {
  return [...playerField, ...(onlineSnapshot ? onlineOpponentField : [opponent])].filter(Boolean);
}

function moveDestroyedCards() {
  playerField = playerField.map(card => {
    if (card?.hp !== 0) return card;
    destroyedCards.player.push(card);
    return null;
  });
  if (opponent?.hp === 0) {
    destroyedCards.opponent.push(opponent);
    opponent = null;
  }
}

function renderGraveyardSlot(side) {
  const slot = graveyardSlots[side];
  const pile = destroyedCards[side];
  const top = pile[pile.length - 1];
  slot.setAttribute("aria-label", `${side === "player" ? "Your" : "Opponent"} graveyard, ${pile.length} cards`);
  slot.replaceChildren(element("span", "graveyard-slot-title", "Graveyard"));
  if (!top) return;
  const face = element("span", "graveyard-face");
  const portrait = element("img", "");
  portrait.alt = "";
  portrait.src = top.definition.image;
  face.append(portrait, element("span", "", top.definition.name));
  slot.append(face);
}

function openGraveyard(side) {
  cancelCardClick();
  const pile = destroyedCards[side];
  graveyardTitle.textContent = side === "player" ? "Your Graveyard" : "Opponent’s Graveyard";
  graveyardEmpty.hidden = pile.length > 0;
  graveyardList.replaceChildren(...[...pile].reverse().map(card => {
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

function renderHandCardPreview() {
  handCardPreview.hidden = !previewCard;
  if (!previewCard) {
    handCardPreview.replaceChildren();
    return;
  }
  const { definition, magnetite } = previewCard;
  const heading = element("header", "hand-preview-heading");
  heading.append(element("h3", "", definition.name),
    element("span", "hand-preview-type", definition.type),
    element("span", "hand-preview-cost", magnetite == null ? "Magnetite cost pending" : `${magnetite} Magnetite`));
  const skills = element("div", "hand-preview-skills");
  for (const skill of definition.skills ?? []) {
    if (!skill) continue;
    const entry = element("div", "skill");
    entry.append(...skillSummary(skill));
    skills.append(entry);
  }
  if (!skills.childElementCount) skills.append(element("p", "skill-effect", "Skills pending"));
  applyFamilyColor(handCardPreview, previewCard);
  handCardPreview.replaceChildren(heading, skills);
}

function selectSummon(card, canAct) {
  const wasSelected = previewCard === card;
  if (!canAct || selectedSkill) {
    previewCard = wasSelected ? null : card;
    render();
    return;
  }
  clearSelection();
  previewCard = wasSelected ? null : card;
  if (wasSelected) {
    feedback = "";
  } else if (!isPlayableCard(card.definition)) {
    feedback = `${card.definition.name} can be drawn and inspected. Its duel stats are pending.`;
  } else if (!canSummon(card)) {
    feedback = `Not enough Magnetite to summon ${card.definition.name}, even with replacement credit.`;
  } else {
    summonCard = card;
    feedback = "";
  }
  render();
}

function canSummon(card, index) {
  return card && (onlineSnapshot ? onlineCanAct() : opponent) && !selectedSkill && playerHand.includes(card) &&
    isPlayableCard(card.definition) && (index === undefined
      ? playerField.some(active => summonCost(card, active) <= magnetite)
      : Number.isInteger(index) && index >= 0 && index < playerField.length &&
        summonCost(card, playerField[index]) <= magnetite);
}

function summonTo(index, card = summonCard) {
  if (!canSummon(card, index)) return;
  if (onlineSnapshot) {
    onlineMenu.submit({ type: "PLAY_CARD", card: card.instanceId, slot: index });
    return;
  }
  const replaced = playerField[index];
  const cost = summonCost(card, replaced);
  if (replaced) {
    replaced.hp = 0;
    destroyedCards.player.push(replaced);
  }
  playerField[index] = card;
  playerHand = playerHand.filter(entry => entry !== card);
  magnetite -= cost;
  feedback = replaced ? `${card.definition.name} replaced ${replaced.definition.name} for ${cost} Magnetite.` :
    `${card.definition.name} summoned for ${cost} Magnetite.`;
  clearSelection();
  render();
  field.children[index].querySelector(".card")?.focus({ preventScroll: true });
}

function beginHandDrag(event) {
  if (!event.isPrimary || event.button !== 0 || handDrag) return;
  const source = event.target.closest("[data-hand-index]");
  if (!source || !hand.contains(source)) return;
  const card = playerHand[Number(source.dataset.handIndex)];
  const press = { card, source, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  handDrag = press;
  press.holdTimer = setTimeout(() => {
    if (handDrag !== press || inspector.open) return;
    press.held = true;
    openInspector(card);
  }, 700);
}

function dropSlotAt(x, y) {
  return document.elementFromPoint(x, y)?.closest("#field > .drop-available") ?? null;
}

function moveHandDrag(event) {
  if (handDrag?.pointerId !== event.pointerId || handDrag.held) return;
  if (!handDrag.preview) {
    if (Math.hypot(event.clientX - handDrag.x, event.clientY - handDrag.y) < 7) return;
    clearTimeout(handDrag.holdTimer);
    if (!canSummon(handDrag.card)) return;
    cancelCardClick();
    const slot = handDrag.source.closest(".slot");
    const preview = slot.cloneNode(true);
    preview.classList.add("drag-preview");
    preview.style.width = `${slot.getBoundingClientRect().width}px`;
    preview.inert = true;
    preview.setAttribute("aria-hidden", "true");
    document.body.append(preview);
    handDrag.preview = preview;
    handDrag.source.classList.add("drag-source");
    for (const destination of field.children) {
      destination.classList.toggle("drop-available", Boolean(canSummon(handDrag.card, Number(destination.dataset.fieldIndex))));
    }
    hand.setPointerCapture(event.pointerId);
  }
  handDrag.preview.style.left = `${event.clientX}px`;
  handDrag.preview.style.top = `${event.clientY}px`;
  handDrag.target?.classList.remove("drop-target");
  handDrag.target = dropSlotAt(event.clientX, event.clientY);
  handDrag.target?.classList.add("drop-target");
}

function cancelHandDrag() {
  if (!handDrag) return;
  const { source, preview, target, pointerId, holdTimer } = handDrag;
  handDrag = null;
  clearTimeout(holdTimer);
  preview?.remove();
  target?.classList.remove("drop-target");
  source.classList.remove("drag-source");
  for (const slot of field.children) slot.classList.remove("drop-available");
  if (hand.hasPointerCapture(pointerId)) hand.releasePointerCapture(pointerId);
}

function finishHandDrag(event) {
  if (handDrag?.pointerId !== event.pointerId) return;
  const { card, preview, held } = handDrag;
  const target = preview && event.type === "pointerup" && dropSlotAt(event.clientX, event.clientY);
  cancelHandDrag();
  if (!preview && !held) return;
  suppressDragClick = true;
  setTimeout(() => { suppressDragClick = false; }, 0);
  if (target) summonTo(Number(target.dataset.fieldIndex), card);
}

function onlineCanAct() {
  return onlineSnapshot.canAct && !onlinePending && !onlineDisconnected;
}

function render() {
  cancelCardClick();
  cancelHandDrag();
  const cards = activeCards();
  const playerAlive = drawPile.length > 0 || playerHand.length > 0 || playerField.some(Boolean);
  const ended = onlineSnapshot ? Boolean(onlineSnapshot.outcome || onlineDisconnected) : !playerAlive || !opponent;
  const canAct = !ended && (!onlineSnapshot || onlineCanAct());
  const eligible = selectedSkill && canAct ? eligibleTargets(actor, selectedSkill, cards) : [];
  const allTargets = selectedSkill?.target.count === "all";
  const renderCard = card => {
    const canTarget = canAct && !allTargets && eligible.includes(card);
    const onClick = canTarget ? () => chooseTarget(card) : null;
    if (!selectedSkill && canAct && card.side === "player" && !summonCard && actionsRemaining(card) > 0) {
      return cardView(card, false, () => {
        actor = card;
        render();
      });
    }
    return cardView(card, canTarget, onClick);
  };
  turnLabel.textContent = `Turn ${turn}`;
  budget.textContent = `${magnetite} / ${database.demo.magnetitePerTurn} Magnetite`;
  endTurn.disabled = !canAct;
  renderGraveyardSlot("player");
  renderGraveyardSlot("opponent");
  renderDrawPile(drawDeck, drawCount, drawPile.length);
  renderDrawPile(opponentDeck, opponentDrawCount, opponentDrawPile.length);
  hand.classList.toggle("hand-overflow", playerHand.length > HAND_SIZE);
  hand.replaceChildren(...playerHand.map((card, index) => {
    const slot = cardView(card, false, () => selectSummon(card, canAct), true);
    slot.dataset.handIndex = index;
    if (canAct && canSummon(card)) {
      slot.querySelector(".card").dataset.dragIndex = index;
    }
    return slot;
  }));
  renderHandCardPreview();
  field.replaceChildren(...playerField.map((card, index) => {
    const affordable = canAct && canSummon(summonCard, index);
    if (card) {
      const slot = affordable ? cardView(card, false, () => summonTo(index)) : renderCard(card);
      slot.dataset.fieldIndex = index;
      if (affordable) {
        const button = slot.querySelector(".card");
        const label = `Replace · ${summonCost(summonCard, card)} MT`;
        button.classList.add("replace-slot");
        button.append(element("span", "replacement-label", label));
        button.setAttribute("aria-label", `Replace ${card.definition.name} for ${summonCost(summonCard, card)} Magnetite`);
      }
      return slot;
    }
    const empty = actionButton(affordable ? `Summon · ${summonCost(summonCard)} MT` : "Empty slot",
      () => summonTo(index), "empty-slot");
    empty.dataset.fieldIndex = index;
    empty.disabled = !affordable;
    empty.setAttribute("aria-label", `${empty.textContent} ${index + 1}`);
    return empty;
  }));
  opponentSlot.replaceChildren(...(onlineSnapshot ? onlineOpponentField : [opponent]).map(card =>
    card ? renderCard(card) : element("div", "empty-slot vacant-slot", "Empty slot")));
  actions.replaceChildren();

  if (ended) {
    title.textContent = onlineSnapshot ? onlineSnapshot.outcome || "Opponent disconnected" :
      playerAlive ? "Victory" : opponent ? "Defeat" : "Draw";
    status.textContent = feedback;
  } else if (!canAct) {
    title.textContent = onlinePending ? "Waiting for the host" : "Opponent’s turn";
    status.textContent = feedback;
  } else if (summonCard) {
    title.textContent = `Summon ${summonCard.definition.name}`;
    status.textContent = `Choose an open slot or replace an active demon at the cost shown. MT means Magnetite.`;
    actions.append(actionButton("Inspect card", () => openInspector(summonCard)));
    actions.append(actionButton("Cancel", () => {
      clearSelection();
      render();
      hand.querySelector(".card:not(:disabled)")?.focus({ preventScroll: true });
    }));
    field.querySelector(".empty-slot:not(:disabled), .replace-slot")?.focus({ preventScroll: true });
  } else if (selectedSkill) {
    title.textContent = allTargets ? selectedSkill.name : `Target ${selectedSkill.name}`;
    if (allTargets) {
      status.textContent = effectText(selectedSkill);
      actions.append(actionButton("Use skill", () => resolveSkill(eligible)));
    } else {
      const remaining = selectedSkill.target.count - targets.length;
      status.textContent = `Select ${remaining} highlighted card${remaining === 1 ? "" : "s"}.`;
    }
    actions.append(actionButton("Back to skills", () => {
      selectedSkill = null;
      targets = [];
      render();
    }));
    (allTargets ? actions.firstElementChild : board.querySelector(".targetable"))?.focus({ preventScroll: true });
  } else if (actor) {
    title.textContent = "Choose a skill";
    const remaining = actionsRemaining(actor);
    status.textContent = `${actor.definition.name} · ${actor.mp} MP · ${remaining} action${remaining === 1 ? "" : "s"} left.`;
    for (const skill of actor.definition.skills) {
      const button = actionButton("", () => {
        selectedSkill = skill;
        render();
      }, "skill");
      button.disabled = !skillAvailable(actor, skill, cards);
      button.append(...skillSummary(skill, actor));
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

function renderDrawPile(deck, label, count) {
  label.textContent = `${count} ${count === 1 ? "card" : "cards"}`;
  deck.classList.toggle("deck-empty", count === 0);
}

hand.addEventListener("pointerdown", beginHandDrag);
hand.addEventListener("lostpointercapture", event => {
  if (event.target === hand && handDrag?.pointerId === event.pointerId) cancelHandDrag();
});
window.addEventListener("pointermove", moveHandDrag);
window.addEventListener("pointerup", finishHandDrag);
window.addEventListener("pointercancel", finishHandDrag);
window.addEventListener("click", event => {
  if (suppressDragClick && event.detail > 0) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}, true);

try {
  const response = await fetch("./cards.json");
  if (!response.ok) throw new Error(`Card database returned HTTP ${response.status}.`);
  database = await response.json();
  database.cards = database.cards.map(card => resolveCardSkills(card, database.skillTemplates ?? {}));
  if (!Number.isSafeInteger(database.demo.magnetitePerTurn) || database.demo.magnetitePerTurn < 0) {
    throw new Error("Turn Magnetite must be a nonnegative integer.");
  }
  definitions = new Map(database.cards.map(card => [card.id, card]));
  deckMenu = setupDeckBuilder(database, {
    inspect: definition => openInspector({ ...definition, definition }, true),
    play: deck => {
      matchDeck = deck;
      resetDuel();
    },
    leaveOnline() {
      onlineMenu?.leave();
      onlineSnapshot = null;
    },
  });
  if (!document.querySelector("#online-menu-button").disabled) onlineMenu = setupOnlineMenu({
    menu: deckMenu, database, definitions, onState: applyOnlineState,
    onPending(pending) {
      onlinePending = pending;
      clearSelection();
      render();
    },
    onRejected(message) {
      feedback = message;
      clearSelection();
      render();
    },
    onDisconnected(message) {
      onlineDisconnected = true;
      onlinePending = false;
      feedback = message;
      clearSelection();
      render();
    },
  });
  document.querySelector("#startup-status").hidden = true;
  reset.disabled = false;
  reset.addEventListener("click", resetDuel);
  for (const [side, slot] of Object.entries(graveyardSlots)) {
    slot.addEventListener("click", () => openGraveyard(side));
  }
  endTurn.addEventListener("click", () => {
    if (onlineSnapshot) {
      onlineMenu.submit({ type: "END_TURN" });
      return;
    }
    turn += 1;
    magnetite = database.demo.magnetitePerTurn;
    for (const card of activeCards()) advanceCardTurn(card);
    clearSelection();
    const drawn = drawPile.shift();
    if (drawn) playerHand.push(drawn);
    feedback = drawn ? `Drew ${drawn.definition.name}. Magnetite and skills refreshed.` :
      "Deck empty. Magnetite and skills refreshed.";
    render();
    if (drawn && hand.classList.contains("hand-overflow")) hand.scrollLeft = hand.scrollWidth;
  });
} catch (error) {
  title.textContent = "Could not load the duel";
  status.textContent = location.protocol === "file:" ?
    "Open the game through a local HTTP server so the browser can load cards.json." : error.message;
  document.querySelector("#startup-status").textContent = status.textContent;
}
