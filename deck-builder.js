import { isPlayableCard, MAX_DECK_SIZE } from "./rules.js";

const MAX_CARDS = MAX_DECK_SIZE;
const MAX_COPIES = 3;
const SAVE_KEY = "smt-card-game.deck.v2";
const LEGACY_SAVE_KEY = "smt-card-game.deck.v1";

function searchText(value) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function setupDeckBuilder(database, { inspect, play, leaveOnline, protagonists, onViewChange }) {
  const get = id => document.getElementById(id);
  const views = ["main-menu", "build-menu", "prebuilt-menu", "library", "protagonist-menu", "online-menu", "board"];
  const prebuilt = {
    starter: { name: "Starter Deck", ids: database.demo.playerDeck },
    rival: { name: "Rival Deck", ids: database.demo.opponentDeck },
  };
  const cards = new Map(database.cards.map(card => [card.id, card]));
  const groups = new Map();
  const searchEntries = database.cards.map(card => ({
    card,
    text: searchText([
      card.type, card.name, ...(card.skills ?? []).filter(Boolean).map(skill => skill.name), ...(card.smt4Skills ?? []),
    ].join(" ")),
  }));
  for (const card of database.cards) {
    if (!groups.has(card.type)) groups.set(card.type, []);
    groups.get(card.type).push(card);
  }
  let custom = [];
  let selected = null;
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE_KEY) ?? localStorage.getItem(LEGACY_SAVE_KEY));
    if (Array.isArray(saved?.custom)) {
      for (const id of saved.custom) {
        if (cards.has(id) && !limitFor(id)) custom.push(id);
      }
    }
    if (saved?.selected === "custom" || Object.hasOwn(prebuilt, saved?.selected)) {
      selected = saved.selected;
    } else if (saved?.selected === undefined && saved?.active === "rival") {
      selected = "rival";
    }
  } catch {
    // A fresh deck can still be built when saved data is unavailable.
  }

  let view;
  let libraryMode;
  let inspection;

  function button(label, className, onClick) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = className;
    item.textContent = label;
    item.addEventListener("click", onClick);
    return item;
  }

  function limitFor(id) {
    if (custom.filter(entry => entry === id).length >= MAX_COPIES) return "Three copies already in your deck.";
    if (custom.length >= MAX_CARDS) return "Your deck is full.";
    return "";
  }

  function matchDeck() {
    if (Object.hasOwn(prebuilt, selected)) return prebuilt[selected];
    return custom.length === MAX_CARDS ? { name: "Custom Deck", ids: custom } : prebuilt.starter;
  }

  function updateDeck() {
    const full = custom.length === MAX_CARDS;
    const deck = matchDeck();
    get("deck-count").textContent = `${custom.length} / ${MAX_CARDS}`;
    get("deck-status").textContent = full ? `${MAX_CARDS} / ${MAX_CARDS} cards · Next match: ${deck.name}` :
      `${custom.length} / ${MAX_CARDS} cards · Complete the deck to use it in a match.`;
    get("use-custom-deck").disabled = !full;
    get("active-deck").textContent = `Selected deck: ${deck.name}`;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({ custom, selected }));
    } catch {
      // The current session can still use the deck.
    }
  }

  function show(next) {
    view = next;
    for (const id of views) get(id).hidden = id !== view;
    get("menu-back").hidden = view === "main-menu";
    get("menu-back").textContent = view === "board" ? "Main menu" : "Back";
    get("reset").hidden = view !== "board";
    get("deck-box").hidden = view !== "library";
    updateDeck();
    onViewChange?.(view);
    document.querySelector(`#${view} button:not([disabled])`)?.focus({ preventScroll: true });
  }

  function showPacks() {
    const packs = [...groups.keys()].sort()
      .map(type => {
        const pack = button(type, "type-pack", () => showType(type));
        pack.style.setProperty("--type-color", database.typeColors[type]);
        return pack;
      });
    get("library-title").textContent = libraryMode === "custom" ? "Build Custom Deck" : "Card Library";
    get("back-to-packs").hidden = true;
    get("type-packs").hidden = false;
    get("library-cards").hidden = true;
    const packGrid = get("type-packs");
    packGrid.replaceChildren(...packs);
    packGrid.parentElement.scrollTop = 0;
  }

  function showType(type) {
    showCards(groups.get(type), type, true);
  }

  function searchLibrary() {
    const query = searchText(get("card-search").value.trim());
    if (!query) {
      showPacks();
      return;
    }
    const terms = query.split(/\s+/);
    const matches = searchEntries.filter(entry => terms.every(term => entry.text.includes(term)))
      .map(entry => entry.card);
    showCards(matches, `Search results (${matches.length})`);
  }

  function showCards(cards, heading, spread = false) {
    get("library-title").textContent = heading;
    get("back-to-packs").hidden = false;
    get("type-packs").hidden = true;
    const grid = get("library-cards");
    grid.hidden = false;
    grid.classList.toggle("spread", spread);
    const entries = [...cards].sort((a, b) => a.name.localeCompare(b.name));
    grid.replaceChildren(...entries.map((card, index) => {
      const tile = button(card.name, "library-card", () => {
        inspection = card.id;
        inspect(card);
        get("inspector-deck-controls").hidden = false;
        get("inspector-deck-status").textContent = limitFor(card.id);
        get("add-to-deck").disabled = Boolean(limitFor(card.id));
      });
      tile.style.setProperty("--type-color", database.typeColors[card.type]);
      if (spread) {
        tile.style.setProperty("--spread-x", `${(2 - index % 5) * 58}px`);
        tile.style.animationDelay = `${Math.min(index, 14) * 22}ms`;
      }
      const image = document.createElement("img");
      image.alt = "";
      image.src = card.image;
      image.loading = "lazy";
      const name = document.createElement("span");
      name.textContent = card.name;
      tile.replaceChildren(image, name);
      if (card.description) {
        const description = document.createElement("span");
        description.className = "card-description";
        description.textContent = card.description;
        tile.append(description);
      }
      return tile;
    }));
    if (!entries.length) {
      const empty = document.createElement("p");
      empty.className = "library-empty";
      empty.setAttribute("role", "status");
      empty.textContent = "No cards match your search.";
      grid.append(empty);
    }
    grid.parentElement.scrollTop = 0;
    if (spread) grid.firstElementChild?.focus({ preventScroll: true });
  }

  function renderDeckList() {
    const list = get("deck-list");
    const counts = new Map();
    for (const id of custom) counts.set(id, (counts.get(id) ?? 0) + 1);
    list.replaceChildren(...[...counts].map(([id, count]) => {
      const row = document.createElement("li");
      const name = document.createElement("span");
      const card = cards.get(id);
      name.textContent = `${count} × ${card.name}${isPlayableCard(card) ? "" : " (stats pending)"}`;
      const remove = button("Remove", "quiet", () => {
        custom.splice(custom.indexOf(id), 1);
        updateDeck();
        renderDeckList();
        list.querySelector("button")?.focus();
      });
      remove.setAttribute("aria-label", `Remove one ${cards.get(id).name}`);
      row.append(name, remove);
      return row;
    }));
  }

  function openLibrary(mode) {
    libraryMode = mode;
    get("card-search").value = "";
    showPacks();
    show("library");
  }

  get("build-menu-button").onclick = () => show("build-menu");
  get("online-menu-button").onclick = () => show("online-menu");
  get("prebuilt-decks").onclick = () => show("prebuilt-menu");
  get("open-library").onclick = () => openLibrary("browse");
  get("custom-deck").onclick = () => openLibrary("custom");
  get("card-search").oninput = searchLibrary;
  get("back-to-packs").onclick = () => {
    get("card-search").value = "";
    showPacks();
    get("card-search").focus();
  };
  get("play-match").onclick = () => {
    get("protagonist-deck").textContent = matchDeck().name;
    show("protagonist-menu");
  };
  get("protagonist-options").replaceChildren(...protagonists.map(protagonist => {
    const choice = button("", "protagonist-choice", () => {
      show("board");
      play(protagonist, matchDeck().ids);
    });
    const portrait = document.createElement("img");
    portrait.src = protagonist.image;
    portrait.alt = "";
    const name = document.createElement("strong");
    name.textContent = protagonist.name;
    const stats = document.createElement("span");
    const generation = document.createElement("span");
    generation.className = "magnetite-text";
    generation.textContent = `${protagonist.magnetitePerTurn} Magnetite per turn`;
    stats.append(`${protagonist.hp} HP · `, generation);
    choice.append(portrait, name, stats);
    return choice;
  }));
  get("menu-back").onclick = () => {
    if (view === "board" || view === "online-menu") leaveOnline();
    show(view === "prebuilt-menu" || view === "library" ? "build-menu" : "main-menu");
  };
  get("prebuilt-options").replaceChildren(...Object.entries(prebuilt).map(([key, deck]) =>
    button(`${deck.name} · ${deck.ids.length} cards`, "menu-choice", () => {
      selected = key;
      show("main-menu");
    })));
  get("deck-box").onclick = () => {
    renderDeckList();
    get("deck-dialog").showModal();
  };
  get("use-custom-deck").onclick = () => {
    if (custom.length !== MAX_CARDS) return;
    selected = "custom";
    get("deck-dialog").close();
    show("main-menu");
  };
  get("add-to-deck").onclick = () => {
    if (view !== "library" || !cards.has(inspection) || limitFor(inspection)) return;
    custom.push(inspection);
    updateDeck();
    const limit = limitFor(inspection);
    get("inspector-deck-status").textContent = limit || `Added to deck · ${custom.length} / ${MAX_CARDS}`;
    get("add-to-deck").disabled = Boolean(limit);
  };
  show("main-menu");
  return { show, deck: () => [...matchDeck().ids] };
}
