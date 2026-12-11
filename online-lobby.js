import { connectRoomPeer } from "./room-peer.js";
import { ROOM_ID } from "./firebase-rooms.js";

const WAIT_MS = 90000;
const randomId = () => crypto.randomUUID().replaceAll("-", "");

export function openLobby(rooms, { mode, code, iceServers, onStatus, onInvite, onChannel, onFailure }) {
  const token = randomId();
  let id;
  let owned;
  let unwatch;
  let peer;
  let stopped = false;
  let leased = false;
  let scanning = false;
  let moving = false;
  let scanTimer;
  let heartbeat;
  let deadline;

  function cleanup() {
    clearInterval(scanTimer);
    clearInterval(heartbeat);
    clearTimeout(deadline);
    unwatch?.();
    peer?.close();
    const previous = owned;
    const roomId = id;
    return (async () => {
      if (roomId && peer) await rooms.removeSignal(roomId).catch(() => {});
      if (previous) {
        await rooms.removeRoom(previous.id).catch(() => {});
        await previous.registration.cancel().catch(() => {});
      }
      if (leased) await rooms.release(token).catch(() => {});
    })();
  }

  function check() {
    if (!stopped) return;
    void cleanup();
    throw new Error("Matchmaking was canceled.");
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    void cleanup();
  }

  function fail(message) {
    if (stopped) return;
    stop();
    onFailure(message);
  }

  async function reserve(roomId) {
    id = roomId;
    await rooms.lease(token, roomId);
    leased = true;
    check();
  }

  function connect(role, room) {
    if (stopped || peer) return;
    clearInterval(scanTimer);
    unwatch?.();
    onStatus("Establishing a peer connection…");
    try {
      const roomId = id;
      peer = connectRoomPeer({
        write: description => rooms.writeSignal(roomId, description),
        watch: (uid, listener, error) => rooms.watchSignal(roomId, uid, listener, error),
      }, { role, room, iceServers, onChannel: channel => onChannel(channel, role), onFailure: fail });
    } catch (error) {
      fail(error.message);
    }
  }

  async function tryPublic(candidates) {
    for (const room of candidates) {
      check();
      if (room.host === rooms.uid || room.guest) continue;
      await reserve(room.id);
      let claimed;
      try {
        claimed = await rooms.claim(room.id, true);
      } catch {
        continue;
      }
      check();
      connect("guest", claimed);
      return true;
    }
    return false;
  }

  async function host(visibility) {
    await reserve(randomId());
    const { room, removeOnDisconnect } = await rooms.create(id, visibility);
    owned = { id, registration: removeOnDisconnect };
    check();
    if (visibility === "private") onInvite(id);
    onStatus(visibility === "private" ? "Waiting for an opponent…" : "Searching for an opponent…");
    unwatch = rooms.watchRoom(id, value => {
      if (value?.guest) connect("host", value);
      else if (!value && !moving) fail("The room is no longer available.");
    }, () => fail("Could not watch the matchmaking room."));

    if (visibility === "public") {
      scanTimer = setInterval(async () => {
        if (scanning || stopped || peer) return;
        scanning = true;
        try {
          const older = (await rooms.publicRooms()).filter(candidate =>
            candidate.host !== rooms.uid && (candidate.expiresAt < room.expiresAt ||
            (candidate.expiresAt === room.expiresAt && candidate.id < id)));
          if (stopped || peer || !older.length) return;
          moving = true;
          // Only retire a room that is still unclaimed. A simultaneous guest
          // claim wins, and this browser stays the host of that room.
          if (!(await rooms.retireWaiting(id))) return;
          unwatch?.();
          clearInterval(scanTimer);
          await removeOnDisconnect.cancel();
          owned = null;
          check();
          if (!(await tryPublic(older))) await host("public");
        } catch (error) {
          if (!stopped) fail(error.message);
        } finally {
          moving = false;
          scanning = false;
        }
      }, 2400);
    }
  }

  async function start() {
    if (mode === "join") {
      if (!ROOM_ID.test(code)) throw new Error("Enter the complete room ID from your invitation.");
      await reserve(code);
      const room = await rooms.claim(code);
      check();
      connect("guest", room);
    } else if (mode === "public") {
      onStatus("Searching for an opponent…");
      const candidates = await rooms.publicRooms();
      check();
      if (!(await tryPublic(candidates))) await host("public");
      void rooms.publicRooms(true).then(stale => Promise.allSettled(stale.map(room =>
        rooms.removeRoom(room.id)))).catch(() => {});
    } else {
      await host("private");
    }
  }

  deadline = setTimeout(() => fail("The connection timed out. Try a new room or configure a TURN relay."), WAIT_MS);
  heartbeat = setInterval(async () => {
    if (stopped || !leased || moving || scanning) return;
    try { await rooms.renew(token, id); }
    catch (error) { fail(error.message); }
  }, 35000);
  void start().catch(error => fail(error.message));
  return {
    stop,
    started() {
      clearTimeout(deadline);
      peer?.finishSignaling();
      if (id) void rooms.removeSignal(id).catch(() => {});
    },
  };
}
