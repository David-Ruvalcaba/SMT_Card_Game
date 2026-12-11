import { connectFirebase, ROOM_ID } from "./firebase-rooms.js";
import { firebaseConfig, firebaseEmulators, iceServers } from "./multiplayer-config.js";
import { onlineDeckError } from "./online-duel.js";
import { openLobby } from "./online-lobby.js";
import { catalogVersion, connectMatch } from "./online-match.js";

export function setupOnlineMenu({ menu, database, definitions, onState, onPending, onRejected, onDisconnected }) {
  const get = id => document.getElementById(id);
  const status = text => { get("online-status").textContent = text; };
  let firebase;
  let attempt;

  function waiting(value) {
    get("online-options").hidden = value;
    get("cancel-online").hidden = !value;
    if (!value) get("online-invite").hidden = true;
  }

  function leave(notify = true) {
    const old = attempt;
    attempt = null;
    if (old) {
      clearTimeout(old.authTimer);
      try { old.match?.close(notify); }
      finally { old.lobby?.stop(); }
    }
    waiting(false);
  }

  async function start(mode, code) {
    if (attempt) return;
    if (!firebaseConfig) {
      status("Online play needs a Firebase project. See the repository README.");
      return;
    }
    const deck = menu.deck();
    const problem = onlineDeckError(deck, definitions);
    if (problem) {
      status(problem);
      return;
    }
    const current = { started: false };
    attempt = current;
    waiting(true);
    status("Connecting to matchmaking…");

    function failed(message) {
      if (attempt !== current) return;
      const started = current.started;
      leave(false);
      status(message);
      if (started) onDisconnected(message);
    }

    current.authTimer = setTimeout(() => failed("Connecting to Firebase timed out. Check your connection and try again."), 20000);
    try {
      firebase ??= connectFirebase(firebaseConfig, firebaseEmulators).catch(error => {
        firebase = null;
        throw error;
      });
      const [rooms, version] = await Promise.all([firebase, catalogVersion(database)]);
      if (attempt !== current) return;
      clearTimeout(current.authTimer);
      current.lobby = openLobby(rooms, {
        mode, code, iceServers, onStatus: status, onFailure: failed,
        onInvite(id) {
          const invite = new URL(location.href);
          invite.searchParams.set("room", id);
          get("invite-room-code").textContent = id;
          get("invite-link").value = invite.href;
          get("online-invite").hidden = false;
        },
        onChannel(channel, role) {
          channel.addEventListener("open", () => status("Connected. Preparing the match…"), { once: true });
          current.match = connectMatch(channel, {
            role, deck, definitions, version, magnetite: database.demo.magnetitePerTurn,
            onState(state) {
              if (attempt !== current) return;
              if (!current.started) {
                current.started = true;
                current.lobby.started();
                menu.show("board");
                get("reset").hidden = true;
              }
              onState(state);
            },
            onPending,
            onError: message => current.started ? onRejected(message) : failed(message),
            onLeave: failed,
          });
        },
      });
    } catch (error) {
      failed(error.message);
    }
  }

  get("create-private").onclick = () => start("private");
  get("find-online").onclick = () => start("public");
  get("join-private").onsubmit = event => {
    event.preventDefault();
    start("join", get("online-room-id").value.trim().toLowerCase());
  };
  get("cancel-online").onclick = () => {
    leave();
    status("Matchmaking canceled.");
  };
  get("copy-invite").onclick = async () => {
    try {
      await navigator.clipboard.writeText(get("invite-link").value);
      status("Invitation copied. Waiting for an opponent…");
    } catch {
      get("invite-link").select();
    }
  };
  const invite = new URLSearchParams(location.search).get("room")?.toLowerCase();
  if (invite) {
    menu.show("online-menu");
    if (ROOM_ID.test(invite)) {
      get("online-room-id").value = invite;
      void start("join", invite);
    } else {
      status("That invitation link has an invalid room ID.");
    }
  }
  return { leave, submit: action => attempt?.match?.submit(action) };
}
