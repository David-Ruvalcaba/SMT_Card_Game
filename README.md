# SMT_Card_Game
This is a fan made card game based on and utilizing assets from SMTIV

## Game code

Put battle MP3s in `music/` and list their filenames in `music/playlist.json`, for example `["battle.mp3", "boss.mp3"]`. Each solo duel randomly selects one track and loops it until the duel ends. The Music button pauses or resumes playback.

To give a protagonist a separate playlist, create a JSON file such as `music/flynn.json` with an array of MP3 filenames. Add `"musicPlaylist": "flynn.json"` to Flynn's entry in `protagonists.json`. A missing or empty playlist uses `music/playlist.json`.

Edit `protagonists.json` to change the solo protagonist roster. Each entry has a name, portrait path, starting HP, Magnetite per turn, and an array of abilities. Abilities use the same attack and support fields as demon skills and spend the protagonist's one ability use per turn. A `self` ability adjusts the protagonist's HP. Other ability targets are active demons.

In solo play, the opponent opens with its starting demon and spends its first Magnetite on summons. After the player ends their first turn, the opponent starts drawing cards and using recovery and attack skills in addition to summoning. On a regular opponent turn that begins with an empty player field, the opponent can also make one direct strike against the protagonist. Reaching zero protagonist HP ends the match in defeat. Clear the opponent's active field to win, even if it still has cards in hand or in its deck.

- `cards.json` defines cards and reusable skills. `DuelCard` in `rules.js` owns each summoned or playable card's mutable match state and behaviors, including damage, turn resets, and modifiers.
- Keep rules that coordinate multiple cards, such as target validation and skill resolution, in the shared rules module. Keep rendering in `game.js` and convert network snapshots to `DuelCard` instances when loading them into the board.

## Online multiplayer integration

Online matches reuse the duel board and the summon costs, skills, modifiers, and target rules in `rules.js`. An independent match engine owns two fields, two shuffled decks, and the current turn. The host runs that engine for both players. Each browser renders a private view containing its own hand, both public fields and graveyards, and counts for the hidden zones.

Firebase anonymous authentication identifies browsers. Realtime Database handles invitations, public discovery, room claims, and WebRTC signaling. An ordered WebRTC data channel carries match actions and state after connection. The practice duel continues to run without Firebase.

### Configure Firebase

1. Create a Firebase project and add a **Web app**. Copy the public web configuration into `firebaseConfig` in [multiplayer-config.js](multiplayer-config.js). Include the Realtime Database URL from the Firebase console.
2. Under **Authentication → Sign-in method**, enable **Anonymous**. Under **Authentication → Settings → Authorized domains**, add your GitHub Pages hostname, such as `david-ruvalcaba.github.io`. Add `localhost` for local testing if needed.
3. Create a **Realtime Database** in locked mode. Publish [firebase-database.rules.json](firebase-database.rules.json) under **Realtime Database → Rules**, or run `firebase deploy --only database --project YOUR_PROJECT_ID` from this folder.
4. Leave `firebaseEmulators` set to `null` in the deployed copy. Commit the public web configuration with the static site and publish it through the existing GitHub Pages branch. Keep service account keys and privileged credentials out of the project.

The rules allow signed-in players to read bounded public-room queries and use high-entropy invitation IDs. Players can claim an open seat only once, using a transaction and a per-account lease. Only the two participants can read their signaling records. Each participant can write only its own offer or answer. A private invitation is a bearer link, so share it with the intended opponent.

### ICE and network setup

The default STUN server helps browsers find a direct route. Add a provider's `turn:` or `turns:` ICE server entry to `iceServers` if direct routes fail on restricted networks. WebRTC needs the TURN username and credential in the browser, so use short-lived credentials or a relay account intended for client-side use. TURN availability, bandwidth limits, and billing depend on your provider. Without TURN, some network pairs cannot connect.

### Test a match

- Serve the project locally with `python -m http.server 8765 --bind 127.0.0.1` and open `http://127.0.0.1:8765/`.
- Open a second browser profile or a private window so Firebase gives it a different anonymous identity. In the first window, choose **Online Multiplayer → Create Private Match**. Open the invite in the second window, or paste the room ID under **Join Private Match**.
- Repeat with **Find Online Match** in both windows to exercise public discovery. Try a third browser on the same invitation, cancel a search, and close one player's tab mid-match.
- Repeat on the HTTPS GitHub Pages URL from two devices on different networks. Check that both boards update after summons and skills and that hands remain face down for the opponent.

The [browser test page](tests/online.html) exercises a real local WebRTC pair, hidden snapshot data, turn and action rejection, duplicate room claims, simultaneous public searching, cancellation, and peer departure with an in-memory signaling adapter.

To test the deployed rules and Firebase client locally, install the Firebase CLI and the emulator prerequisites, then run `firebase emulators:start --only auth,database --project demo-smt`. Temporarily set these values in the local configuration:

```js
export const firebaseConfig = {
  apiKey: "demo-key",
  projectId: "demo-smt",
  databaseURL: "https://demo-smt-default-rtdb.firebaseio.com",
};
export const firebaseEmulators = {
  auth: "http://127.0.0.1:9099",
  database: { host: "127.0.0.1", port: 9000 },
};
```

### Match rules and limitations

- The host takes the first turn. Both players draw five cards and start with four empty active slots. The next player draws one card and receives a fresh Magnetite allowance when the turn passes. A player loses after all their cards are gone from their hand, deck, and field.
- Online decks need 5–10 cards with complete stats and skills. The existing deck selection and three-copy limit apply. Both players need the same game data version.
- The host can see both decks and could modify the match. Guests receive only private snapshots for their own view. This is intended for casual play, with no ranked matchmaking, reconnection, or host migration.
- Waiting rooms time out. Public search skips expired listings and opportunistically removes them. Room and signal cleanup also runs on cancellation and disconnect, and abandoned account leases expire after three minutes. A disconnected match cannot be resumed.
