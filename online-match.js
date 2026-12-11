import { createOnlineDuel, FIELD_SIZE, onlineDeckError } from "./online-duel.js";

const VERSION = 1;
const MAX_MESSAGE = 65536;
const ACTIONS = new Set(["PLAY_CARD", "USE_SKILL", "END_TURN"]);

export async function catalogVersion(database) {
  const playableData = database.cards.map(({ id, hp, mp, magnetite, skills }) => [id, hp, mp, magnetite, skills]);
  const bytes = new TextEncoder().encode(JSON.stringify([database.demo.magnetitePerTurn, playableData]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function validSnapshot(state, definitions) {
  const count = value => Number.isInteger(value) && value >= 0 && value <= 20;
  const card = value => value && definitions.has(value.id) && typeof value.instanceId === "string" &&
    ["hp", "mp", "magnetite", "actionsUsed"].every(key => Number.isSafeInteger(value[key]) && value[key] >= 0) &&
    Array.isArray(value.modifiers) && value.modifiers.length <= 16 &&
    value.modifiers.every(modifier => modifier && ["actions", "damageDealt", "damageTaken"].includes(modifier.stat));
  const pile = values => Array.isArray(values) && values.length <= 20 && values.every(card);
  const side = value => value && count(value.handCount) && count(value.deckCount) &&
    Number.isSafeInteger(value.magnetite) && value.magnetite >= 0 && pile(value.graveyard) &&
    Array.isArray(value.field) && value.field.length === FIELD_SIZE && value.field.every(entry => entry === null || card(entry));
  return state && Number.isSafeInteger(state.revision) && state.revision >= 0 &&
    Number.isSafeInteger(state.turn) && state.turn >= 1 && typeof state.canAct === "boolean" &&
    typeof state.notice === "string" && [null, "Victory", "Defeat", "Draw"].includes(state.outcome) &&
    side(state.yours) && side(state.opponent) && pile(state.yours.hand);
}

export function connectMatch(channel, { role, deck, definitions, magnetite, version, onState, onPending, onError, onLeave }) {
  let duel;
  let state;
  let pending;
  let actionTimer;
  let closed = false;
  const accepted = new Set();

  function send(type, payload = {}) {
    if (channel.readyState !== "open" || closed) throw new Error("The peer connection is closed.");
    channel.send(JSON.stringify({ protocol: VERSION, type, ...payload }));
  }

  function clearPending() {
    clearTimeout(actionTimer);
    if (!pending) return;
    pending = null;
    onPending(false);
  }

  function publish(start = false, ack = null) {
    const remote = duel.snapshot("guest");
    send(start ? "GAME_START" : remote.outcome ? "GAME_OVER" : "GAME_STATE", { state: remote, ack });
    state = duel.snapshot("host");
    onState(state);
  }

  function reject(message, id) {
    send("ACTION_REJECTED", { message, id });
  }

  function receive(event) {
    if (closed || typeof event.data !== "string" || event.data.length > MAX_MESSAGE) return;
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (!message || message.protocol !== VERSION) return;
    if (message.type === "PLAYER_DISCONNECTED") {
      onLeave("Your opponent left the match.");
      return;
    }
    if (role === "host") {
      if (message.type === "PLAYER_READY" && !duel) {
        const problem = message.catalog !== version ? "Both players need the same game version." :
          onlineDeckError(message.deck, definitions);
        if (problem) {
          reject(problem, null);
          onError(problem);
          return;
        }
        duel = createOnlineDuel(definitions, { host: deck, guest: message.deck }, magnetite);
        publish(true);
      } else if (ACTIONS.has(message.type) && duel && typeof message.id === "string" && message.id.length <= 64) {
        if (accepted.has(message.id)) {
          reject("That action was already applied.", message.id);
          return;
        }
        try {
          duel.apply("guest", message);
        } catch (error) {
          reject(error.message, message.id);
          return;
        }
        accepted.add(message.id);
        if (accepted.size > 512) accepted.delete(accepted.values().next().value);
        publish(false, message.id);
      }
      return;
    }

    if (message.type === "ACTION_REJECTED") {
      if (message.id === pending || (!state && message.id === null)) {
        clearPending();
        onError(typeof message.message === "string" ? message.message : "The host rejected that action.");
      }
    } else if (["GAME_START", "GAME_STATE", "GAME_OVER"].includes(message.type) &&
               validSnapshot(message.state, definitions) && (!state || message.state.revision > state.revision)) {
      state = message.state;
      clearPending();
      onState(state);
    }
  }

  channel.addEventListener("message", receive);
  function ready() {
    if (!closed && role === "guest" && channel.readyState === "open") {
      send("PLAYER_READY", { deck, catalog: version });
    }
  }
  if (channel.readyState === "open") queueMicrotask(ready);
  else channel.addEventListener("open", ready, { once: true });

  return {
    submit(action) {
      if (!state?.canAct || pending || closed) return;
      const command = { ...action, id: crypto.randomUUID(), revision: state.revision };
      if (role === "host") {
        try {
          duel.apply("host", command);
          publish();
        } catch (error) {
          onError(error.message);
        }
      } else {
        pending = command.id;
        onPending(true);
        try {
          send(command.type, command);
          actionTimer = setTimeout(() => onLeave("The host stopped responding."), 12000);
        } catch (error) {
          clearPending();
          onLeave(error.message);
        }
      }
    },
    close(notify = true) {
      if (closed) return;
      if (notify && channel.readyState === "open") {
        try { send("PLAYER_DISCONNECTED"); } catch { /* The peer may already be gone. */ }
      }
      closed = true;
      clearTimeout(actionTimer);
      channel.removeEventListener("open", ready);
      channel.removeEventListener("message", receive);
    },
  };
}
