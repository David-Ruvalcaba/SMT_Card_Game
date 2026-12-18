import { BASIC_ATTACK, DuelCard, basicAttackRange, demonActions, eligibleTargets, isPlayableCard, resolveCardSkills, skillAvailable, summonCost, useSkill } from "./rules.js";
import { setupDeckBuilder } from "./deck-builder.js";
import { FIELD_SIZE, HAND_SIZE, shuffleDeck } from "./online-duel.js";
import { setupOnlineMenu } from "./online-menu.js";
import { SoloOpponent } from "./solo-opponent.js";
import { Protagonist } from "./protagonist.js";
import { animateDefeat, animateSkill, animateSummon } from "./duel-motion.js";

const board = document.querySelector("#board");
const musicToggle = document.querySelector("#music-toggle");
const battleMusic = new Audio();
const skillAudio = new Audio();
const defeatAudio = new Audio();
battleMusic.volume = 0.35;
skillAudio.volume = 0.65;
defeatAudio.volume = skillAudio.volume;
battleMusic.loop = true;
const DEFAULT_MUSIC_PLAYLIST = "playlist.json";
const MENU_THEME = "./music/Main%20Theme.mp3";
const musicPlaylists = new Map();
let musicTrack;
let musicEnabled = true;

for (const [id, channels] of [["music-volume", [battleMusic]], ["effects-volume", [skillAudio, defeatAudio]]]) {
  const slider = document.querySelector(`#${id}`);
  slider.addEventListener("input", () => {
    for (const audio of channels) audio.volume = slider.valueAsNumber / 100;
  });
}

function playSound(audio, filename) {
  if (typeof filename !== "string" || !/\.(mp3|wav|ogg)$/i.test(filename) || audio.volume === 0) return;
  audio.src = `./sounds/${encodeURIComponent(filename)}`;
  audio.play().catch(() => {});
}

function playMusic() {
  if (musicTrack && musicEnabled) battleMusic.play().catch(() => {});
}

function selectMusic(track) {
  if (musicTrack === track) return;
  battleMusic.pause();
  musicTrack = track;
  musicToggle.hidden = !track;
  if (track) {
    battleMusic.src = track;
    playMusic();
  }
}

battleMusic.addEventListener("playing", () => musicToggle.setAttribute("aria-pressed", "true"));
battleMusic.addEventListener("pause", () => musicToggle.setAttribute("aria-pressed", "false"));
musicToggle.addEventListener("click", () => {
  musicEnabled = battleMusic.paused;
  if (musicEnabled) playMusic();
  else battleMusic.pause();
});
document.addEventListener("click", event => {
  if (event.isTrusted && !musicToggle.contains(event.target) && musicTrack === MENU_THEME && battleMusic.paused) {
    playMusic();
  }
});

async function loadMusicPlaylist(name) {
  try {
    const response = await fetch(`./music/${encodeURIComponent(name)}`);
    if (!response.ok) return;
    const files = await response.json();
    if (!Array.isArray(files)) return;
    const tracks = files.filter(file => typeof file === "string" && file.toLowerCase().endsWith(".mp3"))
      .map(file => `./music/${encodeURIComponent(file)}`);
    if (tracks.length) musicPlaylists.set(name, tracks);
  } catch {
    // A duel can use the default playlist or run without music.
  }
}
const winOverlay = document.querySelector("#win-overlay");
const hand = document.querySelector("#hand");
const handCardPreview = document.querySelector("#hand-card-preview");
const replaceConfirm = document.querySelector("#replace-confirm");
const protagonistPortrait = document.querySelector("#protagonist-portrait");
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
const magnetiteChange = document.querySelector("#magnetite-change");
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
const cardNodes = new WeakMap();
let actionSequence;
let opponentActing = false;

function cancelActionSequence() {
  if (replaceConfirm.open) replaceConfirm.close("cancel");
  skillAudio.pause();
  defeatAudio.pause();
  actionSequence?.abort();
  actionSequence = null;
  opponentActing = false;
}

let database;
let protagonist;
let drawPile;
let playerHand;
let opponentHand;
let opponentDrawPile;
let playerField;
let opponentField;
const soloOpponent = new SoloOpponent();
let destroyedCards;
let turn;
let magnetite;
let magnetiteChangeTimer;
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
  cancelActionSequence();
  const musicTracks = musicPlaylists.get(protagonist.definition.musicPlaylist)
    ?? musicPlaylists.get(DEFAULT_MUSIC_PLAYLIST) ?? [];
  selectMusic(undefined);
  selectMusic(musicTracks[Math.floor(Math.random() * musicTracks.length)]);
  protagonist = new Protagonist(protagonist.definition, protagonist.deck);
  const matchDeck = protagonist.deck;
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
    return new DuelCard(definition, side);
  };
  drawPile = shuffleDeck(matchDeck).map(id => deal(id, "player"));
  playerHand = drawPile.splice(0, HAND_SIZE);
  opponentDrawPile = shuffleDeck(database.demo.opponentDeck).map(id => deal(id, "opponent"));
  opponentHand = opponentDrawPile.splice(0, HAND_SIZE);
  playerField = Array(FIELD_SIZE).fill(null);
  opponentField = Array(FIELD_SIZE).fill(null);
  opponentField[0] = deal(database.demo.opponentActive, "opponent");
  const openingSummons = [...soloOpponent.summon(opponentHand, opponentField, database.demo.magnetitePerTurn)];
  destroyedCards = { player: [], opponent: [] };
  if (inspector.open) inspector.close();
  if (graveyard.open) graveyard.close();
  turn = 1;
  magnetite = protagonist.advanceTurn();
  showMagnetiteChange(magnetite, true);
  clearSelection();
  const openingNames = [opponentField[0], ...openingSummons].map(demon => demon.definition.name);
  feedback = `The opponent opened with ${openingNames.join(", ")}. Your turn.`;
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
  if (replaceConfirm.open) replaceConfirm.close("cancel");
  const previous = onlineSnapshot;
  const opening = !onlineSnapshot;
  if (opening) selectMusic(undefined);
  onlineSnapshot = state;
  onlinePending = false;
  onlineDisconnected = false;
  const hydrate = (cards, side) => cards.map(card => card && new DuelCard(definitions.get(card.id), side, card));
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
  if (state.canAct && (opening || state.turn !== previous.turn)) {
    showMagnetiteChange(magnetite - (previous?.yours.magnetite ?? 0), true);
  } else if (state.canAct && state.yours.handCount < previous.yours.handCount) {
    showMagnetiteChange(previous.yours.magnetite - magnetite, false);
  } else if (opening) {
    clearTimeout(magnetiteChangeTimer);
    magnetiteChange.textContent = "";
  }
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
    if (card.side === "opponent") node.addEventListener("click", inspect);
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
    playerHand.includes(card) ? "In hand" : `Active · ${card.actionsRemaining} actions left`;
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
  const basicAttack = element("div", "inspector-skill");
  basicAttack.append(element("strong", "skill-name", "Basic Attack"),
    element("span", "skill-effect", basicAttackText(definition)));
  inspectorSkills.append(basicAttack);
  if (!inspector.open) inspector.showModal();
}

function cardView(card, canTarget, onClick, showCost = false) {
  const { definition, side } = card;
  const slot = element("div", `slot ${side}`);
  cardNodes.set(card, slot);
  applyFamilyColor(slot, card);
  const button = element("button", "card");
  button.type = "button";
  button.disabled = card.hp === 0 || !onClick;
  button.classList.toggle("targetable", canTarget);
  button.classList.toggle("selected", targets.includes(card));
  button.classList.toggle("acting", card === actor || card === previewCard);
  button.classList.toggle("destroyed", card.hp === 0);
  const remaining = showCost ? 0 : card.actionsRemaining;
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
    const cost = element("span", "cost", card.magnetite == null ? "—" : String(card.magnetite));
    cost.setAttribute("role", "img");
    cost.setAttribute("aria-label", card.magnetite == null ? "Magnetite cost pending" : `${card.magnetite} Magnetite`);
    portrait.append(cost);
  }
  heading.append(identity);
  face.append(heading);
  if (isPlayableCard(definition)) {
    face.append(statMeter(card, "hp"), statMeter(card, "mp"));
  } else {
    face.append(element("span", "skill-effect", "Stats pending"));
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

function basicAttackText(definition) {
  const { min, max } = basicAttackRange(definition);
  return `${min === max ? min : `${min}–${max}`} HP damage`;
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

function skillSummary(skill, card, showMp = true) {
  const effect = element("span", "skill-effect", effectText(skill));
  highlightMagnetite(effect);
  if (card && skill.kind === "attack") {
    const damage = Math.round(card.outgoingDamage(skill));
    if (damage !== skill.damage) {
      effect.replaceChildren(`(${skill.damage}) `, element("strong", damage > skill.damage ? "buffed-damage" : "", String(damage)),
        ` HP damage · ${targetText(skill.target)}`);
    }
  }
  return [
    element("span", "skill-meta", showMp ? `${skill.kind} · ${skill.mpCost} MP` : skill.kind),
    element("strong", "skill-name", skill.name),
    effect,
  ];
}

function highlightMagnetite(node) {
  const text = node.textContent;
  if (!text.includes("Magnetite")) return;
  const parts = text.split(/([+−-]?\d+ Magnetite|Magnetite)/g);
  node.replaceChildren(...parts.map((part, index) => index % 2 ? element("span", "magnetite-text", part) : part));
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

async function resolveSkill(chosenTargets) {
  const used = selectedSkill;
  if (onlineSnapshot) {
    onlineMenu.submit({ type: "USE_SKILL", card: actor.instanceId, skill: used === BASIC_ATTACK ? "basicAttack" : actor.definition.skills.indexOf(used),
      targets: chosenTargets.map(card => card.instanceId) });
    return;
  }
  if (actionSequence) return;
  const controller = new AbortController();
  actionSequence = controller;
  const acting = actor;
  const cards = activeCards();
  const results = actor instanceof Protagonist
    ? actor.useAbility(used, chosenTargets, cards)
    : useSkill(actor, used, chosenTargets, cards);
  const descriptions = results.map(({ card: target, changes }) => {
    const delta = changes.filter(change => change.amount).map(({ stat, amount }) =>
      `${amount > 0 ? "+" : "−"}${Math.abs(amount)} ${labels[stat]}`).join(", ");
    const result = delta || (used.modifiers?.length ? "" : "unchanged");
    return [target.definition.name, result, target.hp === 0 ? "(destroyed)" : ""].filter(Boolean).join(" ");
  });
  feedback = `${actor.definition.name} used ${used.name}. ${descriptions.join(" · ")}.`;
  clearSelection();
  await playSkillMotion(acting, used, results, controller.signal);
  if (controller.signal.aborted) return;
  actionSequence = null;
  render();
  (field.querySelector('.card:not(:disabled)') || (endTurn.disabled ? graveyardSlots.opponent : endTurn))
    .focus({ preventScroll: true });
}

function cardNode(card) {
  return card instanceof Protagonist ? protagonistPortrait : cardNodes.get(card);
}

async function playSkillMotion(acting, skill, results, signal) {
  render();
  const customSound = skill === BASIC_ATTACK ? acting.definition.basicAttack?.soundEffect : skill.soundEffect;
  const defaultSound = skill.kind === "support" ? "shield.wav" :
    acting instanceof Protagonist ? "cartoonpunch.wav" : undefined;
  await animateSkill(acting, skill.kind, results, cardNode, signal,
    () => playSound(skillAudio, customSound ?? defaultSound));
  if (signal.aborted) return;
  const defeated = results.map(result => result.card).filter(card => card.hp === 0 && !(card instanceof Protagonist));
  if (defeated.length) playSound(defeatAudio, "woosh_fire-2.wav");
  await Promise.all(defeated.map(card => animateDefeat(cardNode(card), graveyardSlots[card.side], signal)));
  if (!signal.aborted) moveDestroyedCards();
}

function activeCards() {
  return [...playerField, ...(onlineSnapshot ? onlineOpponentField : opponentField)].filter(Boolean);
}

function moveDestroyedCards() {
  for (const [side, cards] of [["player", playerField], ["opponent", opponentField]]) {
    cards.forEach((card, index) => {
      if (card?.hp !== 0) return;
      destroyedCards[side].push(card);
      cards[index] = null;
    });
  }
}

function opponentHasActiveDemons() {
  return opponentField.some(card => card?.hp > 0);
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

function renderHandCardPreview(cards) {
  if (actor instanceof Protagonist && !selectedSkill) {
    const { definition } = actor;
    const heading = element("header", "hand-preview-heading");
    heading.append(element("h3", "", definition.name),
      element("span", "hand-preview-status", actor.canUseAbility ? "1 ability available" : "Ability used"));
    const skills = element("div", "hand-preview-skills");
    for (const ability of definition.abilities) {
      const button = actionButton("", () => {
        selectedSkill = ability;
        if (ability.target.side === "self") resolveSkill([actor]);
        else render();
      }, "skill");
      button.disabled = !actor.abilityAvailable(ability, cards);
      button.append(...skillSummary(ability, null, false));
      skills.append(button);
    }
    handCardPreview.classList.add("ability-preview");
    handCardPreview.style.removeProperty("--accent");
    handCardPreview.replaceChildren(heading, skills);
    handCardPreview.hidden = false;
    return;
  }
  handCardPreview.classList.remove("ability-preview");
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
  return card && !actionSequence && (onlineSnapshot ? onlineCanAct() : opponentHasActiveDemons() && !protagonist.defeated) &&
    !selectedSkill && playerHand.includes(card) &&
    isPlayableCard(card.definition) && (index === undefined
      ? playerField.some(active => summonCost(card, active) <= magnetite)
      : Number.isInteger(index) && index >= 0 && index < playerField.length &&
        summonCost(card, playerField[index]) <= magnetite);
}

async function summonTo(index, card = summonCard, origin = cardNode(card)?.getBoundingClientRect()) {
  if (replaceConfirm.open || !canSummon(card, index)) return;
  const replaced = playerField[index];
  const cost = summonCost(card, replaced);
  if (replaced) {
    replaceConfirm.querySelector("#replace-confirm-cost").textContent = `${cost} Magnetite`;
    replaceConfirm.querySelector("#replace-confirm-details").textContent =
      `${card.definition.name} will take the slot. ${replaced.definition.name} will go to your graveyard.`;
    replaceConfirm.returnValue = "cancel";
    const confirmation = new Promise(resolve => {
      replaceConfirm.addEventListener("close", () => resolve(replaceConfirm.returnValue), { once: true });
    });
    replaceConfirm.showModal();
    if (await confirmation !== "replace" || playerField[index] !== replaced || !canSummon(card, index)) return;
  }
  if (onlineSnapshot) {
    onlineMenu.submit({ type: "PLAY_CARD", card: card.instanceId, slot: index });
    return;
  }
  const controller = new AbortController();
  actionSequence = controller;
  const { signal } = controller;
  let departing;
  if (replaced) {
    const oldSlot = cardNode(replaced);
    if (oldSlot && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const rect = oldSlot.getBoundingClientRect();
      departing = oldSlot.cloneNode(true);
      departing.classList.add("departing-card");
      departing.inert = true;
      departing.setAttribute("aria-hidden", "true");
      Object.assign(departing.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px` });
      document.body.append(departing);
    }
    replaced.destroy();
    destroyedCards.player.push(replaced);
  }
  playerField[index] = card;
  playerHand = playerHand.filter(entry => entry !== card);
  magnetite -= cost;
  showMagnetiteChange(cost, false);
  feedback = replaced ? `${card.definition.name} replaced ${replaced.definition.name} for ${cost} Magnetite.` :
    `${card.definition.name} summoned for ${cost} Magnetite.`;
  clearSelection();
  render();
  try {
    await Promise.all([
      animateSummon(cardNode(card), origin, signal),
      animateDefeat(departing, graveyardSlots.player, signal),
    ]);
  } finally {
    departing?.remove();
  }
  if (signal.aborted) return;
  actionSequence = null;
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
  if (target) summonTo(Number(target.dataset.fieldIndex), card, {
    left: event.clientX, top: event.clientY, width: 0, height: 0,
  });
}

function onlineCanAct() {
  return onlineSnapshot.canAct && !onlinePending && !onlineDisconnected;
}

function render() {
  cancelCardClick();
  cancelHandDrag();
  const cards = activeCards();
  const playerAlive = onlineSnapshot || !protagonist.defeated;
  const ended = onlineSnapshot ? Boolean(onlineSnapshot.outcome || onlineDisconnected) :
    !actionSequence && (!playerAlive || !opponentHasActiveDemons());
  const outcome = ended
    ? (onlineSnapshot ? onlineSnapshot.outcome || "Opponent disconnected" : playerAlive ? "Victory" : "Defeat")
    : null;
  winOverlay.hidden = outcome !== "Victory";
  if (ended) selectMusic(MENU_THEME);
  const canAct = !ended && !actionSequence && (!onlineSnapshot || onlineCanAct());
  const usingAbility = actor instanceof Protagonist;
  const eligible = selectedSkill && canAct
    ? (usingAbility ? actor.targetsFor(selectedSkill, cards) : eligibleTargets(actor, selectedSkill, cards))
    : [];
  const allTargets = selectedSkill?.target.count === "all";
  const renderCard = card => {
    const canTarget = canAct && !allTargets && eligible.includes(card);
    const onClick = canTarget ? () => chooseTarget(card) : null;
    if (!selectedSkill && canAct && card.side === "player" && !summonCard && card.actionsRemaining > 0) {
      return cardView(card, false, () => {
        clearSelection();
        actor = card;
        render();
      });
    }
    return cardView(card, canTarget, onClick);
  };
  turnLabel.textContent = `Turn ${turn}`;
  const generation = onlineSnapshot ? database.demo.magnetitePerTurn : protagonist.definition.magnetitePerTurn;
  budget.textContent = `${magnetite} / ${generation} Magnetite`;
  endTurn.disabled = !canAct;
  protagonistPortrait.hidden = Boolean(onlineSnapshot);
  if (!onlineSnapshot) {
    const { definition, hp } = protagonist;
    const portrait = element("img");
    portrait.src = definition.image;
    portrait.alt = "";
    protagonistPortrait.replaceChildren(portrait, element("strong", "", definition.name),
      element("span", "protagonist-hp", `${hp} / ${definition.hp} HP`));
    protagonistPortrait.disabled = !canAct;
    protagonistPortrait.setAttribute("aria-expanded", String(usingAbility && !selectedSkill));
    protagonistPortrait.setAttribute("aria-label", `${definition.name}, ${hp} of ${definition.hp} HP. Abilities`);
  }
  renderGraveyardSlot("player");
  renderGraveyardSlot("opponent");
  renderDrawPile(drawDeck, drawCount, drawPile.length);
  renderDrawPile(opponentDeck, opponentDrawCount, opponentDrawPile.length);
  hand.classList.toggle("hand-overflow", playerHand.length > HAND_SIZE);
  hand.replaceChildren(...playerHand.map((card, index) => {
    const slot = cardView(card, false, actionSequence ? null : () => selectSummon(card, canAct), true);
    slot.dataset.handIndex = index;
    if (canAct && canSummon(card)) {
      slot.querySelector(".card").dataset.dragIndex = index;
    }
    return slot;
  }));
  renderHandCardPreview(cards);
  field.replaceChildren(...playerField.map((card, index) => {
    const affordable = canAct && canSummon(summonCard, index);
    if (card) {
      const slot = affordable ? cardView(card, false, () => summonTo(index)) : renderCard(card);
      slot.dataset.fieldIndex = index;
      if (affordable) {
        const button = slot.querySelector(".card");
        button.classList.add("replace-slot");
        button.setAttribute("aria-label", `Replace ${card.definition.name} for ${summonCost(summonCard, card)} Magnetite`);
      }
      return slot;
    }
    const empty = actionButton("", () => summonTo(index), affordable ? "empty-slot summon-slot" : "empty-slot");
    empty.dataset.fieldIndex = index;
    empty.disabled = !affordable;
    empty.setAttribute("aria-label", affordable
      ? `Summon to slot ${index + 1} for ${summonCost(summonCard)} Magnetite`
      : `Empty slot ${index + 1}`);
    return empty;
  }));
  opponentSlot.replaceChildren(...(onlineSnapshot ? onlineOpponentField : opponentField).map(card =>
    card ? renderCard(card) : element("div", "empty-slot")));
  actions.replaceChildren();

  if (ended) {
    title.textContent = outcome;
    status.textContent = feedback;
  } else if (!canAct) {
    title.textContent = opponentActing || onlineSnapshot
      ? (onlinePending ? "Waiting for the host" : "Opponent’s turn") : "Resolving move";
    status.textContent = feedback;
  } else if (summonCard) {
    title.textContent = `Summon ${summonCard.definition.name}`;
    status.textContent = "";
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
      actions.append(actionButton(usingAbility ? "Use ability" : "Use skill", () => resolveSkill(eligible)));
    } else {
      const remaining = selectedSkill.target.count - targets.length;
      status.textContent = `Select ${remaining} highlighted card${remaining === 1 ? "" : "s"}.`;
    }
    actions.append(actionButton(usingAbility ? "Back to abilities" : "Back to skills", () => {
      selectedSkill = null;
      targets = [];
      render();
      if (usingAbility) (handCardPreview.querySelector("button:not(:disabled)") || protagonistPortrait).focus();
    }));
    (allTargets ? actions.firstElementChild : board.querySelector(".targetable"))?.focus({ preventScroll: true });
  } else if (usingAbility) {
    title.textContent = "Protagonist abilities";
    status.textContent = "";
  } else if (actor) {
    title.textContent = "Choose a skill";
    const remaining = actor.actionsRemaining;
    status.textContent = `${actor.definition.name} · ${actor.mp} MP · ${remaining} action${remaining === 1 ? "" : "s"} left.`;
    for (const skill of demonActions(actor)) {
      const button = actionButton("", () => {
        selectedSkill = skill;
        render();
      }, "skill");
      button.disabled = !skillAvailable(actor, skill, cards);
      if (skill === BASIC_ATTACK) {
        button.append(element("strong", "skill-name", skill.name),
          element("span", "skill-effect", basicAttackText(actor.definition)));
      }
      else button.append(...skillSummary(skill, actor));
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
  highlightMagnetite(status);
}

function renderDrawPile(deck, label, count) {
  label.textContent = `${count} ${count === 1 ? "card" : "cards"}`;
  deck.classList.toggle("deck-empty", count === 0);
}

function showMagnetiteChange(amount, gained) {
  clearTimeout(magnetiteChangeTimer);
  magnetiteChange.classList.toggle("magnetite-spent", !gained);
  magnetiteChange.textContent = `${gained ? "+" : "−"}${amount}`;
  magnetiteChangeTimer = setTimeout(() => { magnetiteChange.textContent = ""; }, 2800);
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
  const [response, protagonistResponse] = await Promise.all([
    fetch("./cards.json"), fetch("./protagonists.json"),
  ]);
  if (!response.ok) throw new Error(`Card database returned HTTP ${response.status}.`);
  if (!protagonistResponse.ok) throw new Error(`Protagonist database returned HTTP ${protagonistResponse.status}.`);
  database = await response.json();
  const protagonists = (await protagonistResponse.json()).map(Protagonist.parseDefinition);
  const playlistNames = new Set([DEFAULT_MUSIC_PLAYLIST]);
  for (const { musicPlaylist } of protagonists) {
    if (typeof musicPlaylist === "string" && musicPlaylist.toLowerCase().endsWith(".json")) {
      playlistNames.add(musicPlaylist);
    }
  }
  await Promise.all([...playlistNames].map(loadMusicPlaylist));
  if (!protagonists.length) throw new Error("Add at least one protagonist to start a match.");
  database.cards = database.cards.map(card => resolveCardSkills(card, database.skillTemplates ?? {}));
  if (!Number.isSafeInteger(database.demo.magnetitePerTurn) || database.demo.magnetitePerTurn < 0) {
    throw new Error("Turn Magnetite must be a nonnegative integer.");
  }
  definitions = new Map(database.cards.map(card => [card.id, card]));
  deckMenu = setupDeckBuilder(database, {
    onViewChange: view => {
      if (view !== "board") selectMusic(MENU_THEME);
    },
    inspect: definition => openInspector({ ...definition, definition }, true),
    protagonists,
    play: (definition, deck) => {
      protagonist = new Protagonist(definition, deck);
      resetDuel();
    },
    leaveOnline() {
      cancelActionSequence();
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
  protagonistPortrait.addEventListener("click", () => {
    const wasOpen = actor === protagonist && !selectedSkill;
    clearSelection();
    if (!wasOpen) actor = protagonist;
    render();
    if (!wasOpen) handCardPreview.querySelector("button:not(:disabled)")?.focus();
  });
  for (const [side, slot] of Object.entries(graveyardSlots)) {
    slot.addEventListener("click", () => openGraveyard(side));
  }
  endTurn.addEventListener("click", async () => {
    if (onlineSnapshot) {
      onlineMenu.submit({ type: "END_TURN" });
      return;
    }
    if (actionSequence || protagonist.defeated || !opponentHasActiveDemons()) return;
    const controller = new AbortController();
    actionSequence = controller;
    opponentActing = true;
    const { signal } = controller;
    const enemyDraw = opponentDrawPile.shift();
    if (enemyDraw) opponentHand.push(enemyDraw);
    clearSelection();
    const moves = [];
    for (const move of soloOpponent.takeTurn({
      hand: opponentHand, field: opponentField, playerField, protagonist,
      magnetite: database.demo.magnetitePerTurn,
    })) {
      moves.push(move.message);
      feedback = move.message;
      renderEnemyHand();
      if (move.summoned) {
        render();
        await animateSummon(cardNode(move.summoned), enemyHand.getBoundingClientRect(), signal);
      } else {
        await playSkillMotion(move.actor, move.skill, move.results, signal);
      }
      if (signal.aborted) return;
    }
    const opponentMove = moves.length ? moves.join(" ") : "Opponent passed.";
    renderEnemyHand();
    actionSequence = null;
    opponentActing = false;
    if (protagonist.defeated) {
      feedback = opponentMove;
      render();
      return;
    }
    turn += 1;
    const previousMagnetite = magnetite;
    magnetite = protagonist.advanceTurn();
    showMagnetiteChange(magnetite - previousMagnetite, true);
    for (const card of playerField.filter(Boolean)) card.advanceTurn();
    const drawn = drawPile.shift();
    if (drawn) playerHand.push(drawn);
    feedback = drawn ? `Drew ${drawn.definition.name}. Magnetite and skills refreshed.` :
      "Deck empty. Magnetite and skills refreshed.";
    feedback = `${opponentMove} ${feedback}`;
    render();
    if (drawn && hand.classList.contains("hand-overflow")) hand.scrollLeft = hand.scrollWidth;
  });
} catch (error) {
  title.textContent = "Could not load the duel";
  status.textContent = location.protocol === "file:" ?
    "Open the game through a local HTTP server so the browser can load cards.json." : error.message;
  document.querySelector("#startup-status").textContent = status.textContent;
}
