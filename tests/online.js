import { createOnlineDuel } from "../online-duel.js";
import { openLobby } from "../online-lobby.js";
import { catalogVersion, connectMatch } from "../online-match.js";
import { resolveCardSkills } from "../rules.js";

function assert(value, message) {
  if (!value) throw new Error(message);
}

async function until(condition, label) {
  const deadline = performance.now() + 16000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error(label + " timed out.");
    await new Promise(resolve => setTimeout(resolve, 30));
  }
}

// Implements the room contract in memory. The peers and their ordered data
// channel are real WebRTC connections, without external signaling or ICE servers.
function testRooms({ simultaneous = false } = {}) {
  const data = new Map();
  const signals = new Map();
  const listeners = new Map();
  const leases = new Map();
  let firstWalks = 0;
  function key(map, id) { return (map === data ? "room:" : "signal:") + id; }
  function write(map, id, value) {
    if (value) map.set(id, value);
    else map.delete(id);
    for (const call of listeners.get(key(map, id)) ?? []) queueMicrotask(() => call(value));
  }
  function watch(map, id, listener) {
    const path = key(map, id);
    const group = listeners.get(path) ?? new Set();
    listeners.set(path, group);
    group.add(listener);
    queueMicrotask(() => { if (group.has(listener)) listener(map.get(id)); });
    return () => group.delete(listener);
  }
  return {
    size: () => data.size,
    client(uid) {
      return {
        uid,
        async lease(token, room) {
          assert(!leases.has(uid) || leases.get(uid).token === token, "Duplicate account lease");
          leases.set(uid, { token, room });
        },
        async release(token) {
          if (leases.get(uid)?.token === token) leases.delete(uid);
        },
        async renew() {},
        async create(id, visibility) {
          const room = { host: uid, visibility, expiresAt: Date.now() + 150000 };
          write(data, id, room);
          return { room, removeOnDisconnect: { async cancel() {} } };
        },
        async claim(id, publicOnly) {
          const room = data.get(id);
          assert(room && room.host !== uid && !room.guest &&
            (!publicOnly || room.visibility === "public"), "Room unavailable");
          const claimed = { ...room, guest: uid };
          write(data, id, claimed);
          return claimed;
        },
        async publicRooms(expired) {
          if (expired || (simultaneous && ++firstWalks <= 2)) return [];
          return [...data.entries()].filter(([, room]) => room.visibility === "public" && !room.guest)
            .map(([id, room]) => ({ id, ...room }));
        },
        async retireWaiting(id) {
          const room = data.get(id);
          if (room?.host !== uid || room.guest) return false;
          write(data, id, null);
          return true;
        },
        async removeRoom(id) { write(data, id, null); },
        async removeSignal(id) { write(signals, id + uid, null); },
        async writeSignal(id, description) { write(signals, id + uid, description.toJSON()); },
        watchRoom: (id, listener) => watch(data, id, listener),
        watchSignal: (id, peer, listener) => watch(signals, id + peer, listener),
      };
    },
  };
}

async function run() {
  const database = await fetch("../cards.json").then(response => response.json());
  const definitions = new Map(database.cards.map(card => {
    const resolved = resolveCardSkills(card, database.skillTemplates ?? {});
    return [card.id, resolved];
  }));
  const attack = { name: "Test attack", kind: "attack", mpCost: 1, damage: 1000, target: { side: "enemy", count: 1 } };
  const otherAttack = { ...attack, name: "Test strike" };
  for (const id of ["test-host-1", "test-host-2", "test-guest-1", "test-guest-2"]) {
    definitions.set(id, { id, name: id, hp: 50, mp: 20, magnetite: 2, skills: [attack, otherAttack] });
  }
  const makeDeck = side => Array.from({ length: 6 }, (_, i) => `test-${side}-${i % 2 + 1}`);
  const decks = { host: makeDeck("host"), guest: makeDeck("guest") };
  const duel = createOnlineDuel(definitions, decks, 5);
  const hostView = duel.snapshot("host");
  assert(hostView.yours.hand.length === 5 && hostView.yours.deckCount === 1, "Incorrect opening hand");
  assert(!Object.hasOwn(hostView.opponent, "hand") && !JSON.stringify(hostView).includes("test-guest"),
    "Hidden opponent data leaked");
  const summon = (snapshot, slot = 0) => ({
    type: "PLAY_CARD", revision: snapshot.revision, card: snapshot.yours.hand[0].instanceId, slot,
  });
  function rejects(fn, message) {
    let rejected = false;
    try { fn(); } catch { rejected = true; }
    assert(rejected, message);
  }
  rejects(() => duel.apply("guest", summon(duel.snapshot("guest"))), "Guest acted out of turn");
  duel.apply("host", summon(hostView));
  rejects(() => duel.apply("host", summon(hostView, 1)), "Stale action accepted");
  rejects(() => duel.apply("host", summon(duel.snapshot("host"), 4)), "Invalid slot accepted");
  duel.apply("host", summon(duel.snapshot("host"), 1));
  rejects(() => duel.apply("host", summon(duel.snapshot("host"), 2)), "Unaffordable summon accepted");
  duel.apply("host", { type: "END_TURN", revision: 2 });
  const guestView = duel.snapshot("guest");
  assert(guestView.canAct && guestView.yours.deckCount === 0, "Turn or draw did not advance");
  duel.apply("guest", summon(guestView));
  const next = duel.snapshot("guest");
  const attackAction = {
    type: "USE_SKILL", revision: next.revision, card: next.yours.field[0].instanceId,
    skill: 0, targets: [next.opponent.field[0].instanceId],
  };
  duel.apply("guest", attackAction);
  assert(duel.snapshot("host").yours.graveyard.length === 1 && !duel.snapshot("host").yours.field[0],
    "Skill or graveyard did not synchronize");

  const replace = createOnlineDuel(definitions, decks, 2);
  replace.apply("host", summon(replace.snapshot("host")));
  const beforeReplacement = replace.snapshot("host");
  replace.apply("host", summon(beforeReplacement));
  const afterReplacement = replace.snapshot("host");
  assert(afterReplacement.yours.magnetite === 0 &&
    afterReplacement.yours.field[0].instanceId === beforeReplacement.yours.hand[0].instanceId &&
    afterReplacement.yours.graveyard[0].instanceId === beforeReplacement.yours.field[0].instanceId,
    "Replacement did not apply the cost credit and move the previous demon to the graveyard");

  const finish = createOnlineDuel(definitions, { host: decks.host.slice(0, 5), guest: decks.guest.slice(0, 5) }, 5);
  const end = side => finish.apply(side, { type: "END_TURN", revision: finish.snapshot(side).revision });
  finish.apply("host", summon(finish.snapshot("host")));
  end("host");
  for (let i = 0; i < 5; i++) {
    finish.apply("guest", summon(finish.snapshot("guest")));
    end("guest");
    const view = finish.snapshot("host");
    finish.apply("host", {
      type: "USE_SKILL", revision: view.revision, card: view.yours.field[0].instanceId,
      skill: 0, targets: [view.opponent.field[0].instanceId],
    });
    if (!view.outcome && i < 4) end("host");
  }
  assert(finish.snapshot("host").outcome === "Victory" && finish.snapshot("guest").outcome === "Defeat",
    "Match did not end when the opponent ran out of cards");

  const version = await catalogVersion(database);
  const world = testRooms();
  const links = [];
  const controllers = [];
  const failures = [];
  let invitation;
  function enter(world, uid, mode, code) {
    const view = {};
    const lobby = openLobby(world.client(uid), {
      mode, code, iceServers: [], onStatus() {}, onInvite: id => { invitation = id; },
      onFailure: message => failures.push(message),
      onChannel(channel, role) {
        view.role = role;
        view.channel = channel;
        view.match = connectMatch(channel, {
          role, definitions, version, deck: decks[role], magnetite: 5,
          onState(state) { view.state = state; lobby.started(); },
          onPending() {},
          onError: message => failures.push(message),
          onLeave: message => { view.disconnect = message; },
        });
        links.push(view.match);
      },
    });
    controllers.push(lobby);
    return view;
  }

  try {
    const a = enter(world, "a", "private");
    await until(() => invitation, "Private invitation");
    const b = enter(world, "b", "join", invitation);
    enter(world, "c", "join", invitation);
    await until(() => a.state && b.state, "Private WebRTC connection");
    assert(failures.length === 1 && failures[0] === "Room unavailable", "Third guest was not rejected");
    assert(a.state.canAct && !b.state.canAct && !("hand" in b.state.opponent), "Private initial state");
    a.match.submit(summon(a.state));
    await until(() => b.state.revision === 1, "Host summon replication");
    assert(b.state.opponent.field[0]?.id === a.state.yours.field[0]?.id, "Public field differs");
    a.match.submit({ type: "END_TURN" });
    await until(() => b.state.canAct, "Turn handoff");
    b.match.submit(summon(b.state));
    await until(() => a.state.revision === 3 && b.state.revision === 3, "Guest summon replication");
    const repeated = { protocol: 1, type: "END_TURN", id: "repeat-id", revision: 3 };
    b.channel.send(JSON.stringify(repeated));
    await until(() => a.state.revision === 4, "Guest end turn");
    a.match.submit({ type: "END_TURN" });
    await until(() => b.state.revision === 5, "Second guest turn");
    let rejection;
    b.channel.addEventListener("message", event => {
      const message = JSON.parse(event.data);
      if (message.type === "ACTION_REJECTED" && message.id === repeated.id) rejection = message.message;
    });
    b.channel.send(JSON.stringify({ ...repeated, revision: 5 }));
    await until(() => rejection, "Duplicate action rejection");
    assert(a.state.revision === 5, "Duplicate action advanced the match");
    b.match.close();
    await until(() => a.disconnect, "Peer departure");

    const queue = testRooms({ simultaneous: true });
    const first = enter(queue, "first", "public");
    const second = enter(queue, "second", "public");
    await until(() => first.state && second.state, "Simultaneous public search");
    assert(first.role !== second.role && queue.size() === 1, "Parallel queues did not reconcile");
    const canceled = testRooms();
    enter(canceled, "cancel", "private");
    await until(() => canceled.size() === 1, "Canceled room creation");
    controllers.at(-1).stop();
    await until(() => canceled.size() === 0, "Canceled room cleanup");
  } finally {
    for (const link of links) link.close(false);
    for (const controller of controllers) controller.stop();
  }
}

const result = document.querySelector("#result");
run().then(() => {
  result.textContent = "PASS: authority, hidden information, private and public WebRTC, room claims, cancellation, and peer departure.";
  result.dataset.status = "pass";
}).catch(error => {
  result.textContent = error.stack;
  result.dataset.status = "fail";
});
