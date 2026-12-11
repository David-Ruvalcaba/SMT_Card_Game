function waitForIce(peer, timeout = 9000) {
  if (peer.iceGatheringState === "complete") return Promise.resolve();
  return new Promise(resolve => {
    function finish() {
      clearTimeout(timer);
      peer.removeEventListener("icegatheringstatechange", check);
      resolve();
    }
    function check() {
      if (peer.iceGatheringState === "complete") finish();
    }
    const timer = setTimeout(finish, timeout);
    peer.addEventListener("icegatheringstatechange", check);
  });
}

export function connectRoomPeer(signaling, { room, role, iceServers, onChannel, onFailure }) {
  const peer = new RTCPeerConnection({ iceServers });
  const remote = role === "host" ? room.guest : room.host;
  const receiveType = role === "host" ? "answer" : "offer";
  let closed = false;
  let received = false;
  let channel;
  let grace;
  let unwatch;

  function fail(message) {
    if (!closed) onFailure(message);
  }

  function attach(dataChannel) {
    channel = dataChannel;
    channel.addEventListener("close", () => fail("Your opponent disconnected."));
    channel.addEventListener("error", () => fail("The peer connection stopped working."));
    onChannel(channel);
  }

  async function publish(description) {
    if (closed) return;
    await peer.setLocalDescription(description);
    await waitForIce(peer);
    if (!closed) await signaling.write(peer.localDescription);
  }

  peer.addEventListener("connectionstatechange", () => {
    clearTimeout(grace);
    if (peer.connectionState === "failed") fail("Could not connect to your opponent. This network may require TURN.");
    if (peer.connectionState === "disconnected") {
      grace = setTimeout(() => fail("Your opponent disconnected."), 7000);
    }
  });

  if (role === "host") attach(peer.createDataChannel("smt-duel", { ordered: true }));
  else peer.addEventListener("datachannel", event => {
    if (!channel && event.channel.label === "smt-duel" && event.channel.ordered &&
        event.channel.maxPacketLifeTime === null && event.channel.maxRetransmits === null) {
      attach(event.channel);
    } else {
      event.channel.close();
    }
  });

  unwatch = signaling.watch(remote, async description => {
    if (closed || received || !description || description.type !== receiveType) return;
    received = true;
    try {
      await peer.setRemoteDescription(description);
      if (role === "guest" && !closed) await publish(await peer.createAnswer());
    } catch {
      fail("The WebRTC handshake could not be completed.");
    }
  }, () => fail("The signaling connection was lost."));
  if (role === "host") {
    peer.createOffer().then(publish).catch(() => fail("The WebRTC offer could not be sent."));
  }
  return {
    finishSignaling() {
      unwatch?.();
      unwatch = null;
    },
    close() {
      closed = true;
      clearTimeout(grace);
      unwatch?.();
      channel?.close();
      peer.close();
    },
  };
}
