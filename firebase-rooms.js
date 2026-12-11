const SDK = "https://www.gstatic.com/firebasejs/12.7.0/";
const ROOM_TIME = 150000;
const LEASE_TIME = 180000;
export const ROOM_ID = /^[0-9a-f]{32}$/;

export async function connectFirebase(config, emulators) {
  if (!config?.apiKey || !config.databaseURL) throw new Error("Online play needs a Firebase project. See the repository README.");
  const [{ initializeApp }, auth, db] = await Promise.all([
    import(SDK + "firebase-app.js"), import(SDK + "firebase-auth.js"), import(SDK + "firebase-database.js"),
  ]);
  const app = initializeApp(config, "smt-multiplayer");
  const identity = auth.getAuth(app);
  const database = db.getDatabase(app);
  if (emulators) {
    auth.connectAuthEmulator(identity, emulators.auth);
    db.connectDatabaseEmulator(database, emulators.database.host, emulators.database.port);
  }
  await identity.authStateReady();
  const user = identity.currentUser ?? (await auth.signInAnonymously(identity)).user;
  return createFirebaseRooms(database, db, user.uid);
}

export function createFirebaseRooms(database, db, uid) {
  const ref = path => db.ref(database, path);
  const change = (path, update) => db.runTransaction(ref(path), update, { applyLocally: false });
  const read = async path => (await db.get(ref(path))).val();
  const watch = (path, listener, onError) => db.onValue(ref(path), value => listener(value.val()), onError);
  const disconnect = path => db.onDisconnect(ref(path));
  let offset = 0;
  db.onValue(ref(".info/serverTimeOffset"), snapshot => { offset = snapshot.val() ?? 0; });
  const now = () => Date.now() + offset;
  const lockPath = `online/locks/${uid}`;
  const roomPath = id => `online/rooms/${id}`;
  const listingPath = id => `online/publicRooms/${id}`;
  const signalPath = (id, peer) => `online/signals/${id}/${peer}`;
  const removeListing = id => db.remove(ref(listingPath(id)));
  async function removeRoom(id) {
    await removeListing(id).catch(() => {});
    await db.remove(ref(roomPath(id)));
  }

  async function lease(token, room) {
    const result = await change(lockPath, previous => {
      if (previous && previous.token !== token && previous.expiresAt > now()) return;
      return { token, room, expiresAt: now() + LEASE_TIME };
    });
    if (!result.committed) throw new Error("This account is already joining or playing a match in another tab.");
  }

  // A lease is released only by the same attempt that created it.
  const release = token => change(lockPath, old => old === null || old.token === token ? null : undefined);
  const renew = async (token, room) => {
    const result = await change(lockPath, old => old?.token === token && old.room === room
      ? { ...old, expiresAt: now() + LEASE_TIME } : old === null ? null : undefined);
    if (!result.committed || result.snapshot.val()?.token !== token) throw new Error("The matchmaking session expired.");
  };

  async function create(id, visibility) {
    const expiresAt = now() + ROOM_TIME;
    const room = { host: uid, visibility, expiresAt };
    const cleanup = [disconnect(roomPath(id))];
    await db.set(ref(roomPath(id)), room);
    try {
      await cleanup[0].remove();
      if (visibility === "public") {
        cleanup.push(disconnect(listingPath(id)));
        await db.set(ref(listingPath(id)), { host: uid, expiresAt });
        await cleanup[1].remove();
      }
    } catch (error) {
      await removeRoom(id).catch(() => {});
      await Promise.allSettled(cleanup.map(entry => entry.cancel()));
      throw error;
    }
    return { room, removeOnDisconnect: { cancel: () => Promise.allSettled(cleanup.map(entry => entry.cancel())) } };
  }

  async function claim(id, publicOnly = false) {
    const room = await read(roomPath(id));
    if (!room || room.guest || room.host === uid || room.expiresAt <= now() ||
        (publicOnly && room.visibility !== "public")) {
      throw new Error("That room is unavailable.");
    }
    const result = await change(roomPath(id), current => {
      if (current === null) return null;
      if (current.guest || current.host !== room.host || current.expiresAt <= now()) return;
      return { ...current, guest: uid };
    });
    if (!result.committed || result.snapshot.val()?.guest !== uid) throw new Error("That room was already taken.");
    const claimed = result.snapshot.val();
    if (claimed.visibility === "public") await removeListing(id).catch(() => {});
    return claimed;
  }

  async function publicRooms(expired = false) {
    const start = expired ? 1 : now();
    const constraints = [db.orderByChild("expiresAt"), db.startAt(start), db.limitToLast(24)];
    if (expired) constraints.push(db.endAt(now()));
    const snapshot = await db.get(db.query(ref("online/publicRooms"), ...constraints));
    const rooms = [];
    snapshot.forEach(entry => { rooms.push({ id: entry.key, ...entry.val() }); });
    return rooms;
  }

  return {
    uid, lease, release, renew, create, claim, publicRooms,
    watchRoom: (id, listener, failure) => watch(roomPath(id), listener, failure),
    async retireWaiting(id) {
      const result = await change(roomPath(id), room =>
        room === null || (room.host === uid && !room.guest) ? null : undefined);
      if (result.committed) await removeListing(id).catch(() => {});
      return result.committed;
    },
    removeRoom,
    watchSignal: (id, peer, listener, failure) => watch(signalPath(id, peer), listener, failure),
    async writeSignal(id, description) {
      const path = signalPath(id, uid);
      await disconnect(path).remove();
      await db.set(ref(path), { type: description.type, sdp: description.sdp });
    },
    async removeSignal(id) {
      const path = signalPath(id, uid);
      await db.remove(ref(path));
      await disconnect(path).cancel();
    },
  };
}
