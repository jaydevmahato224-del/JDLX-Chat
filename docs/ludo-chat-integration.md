# Ludo → JDLX Chat Integration Guide

The standalone Ludo prototype lives completely outside `src/` inside **`ludo-lab/`**
and runs on its own dev server (**`http://localhost:5180/`**) with zero changes to
JDLX Chat routes, auth, ads, or Buddy.

## Standalone Commands
```bash
cd ludo-lab
npm run dev      # http://localhost:5180/
npm test         # Pure engine & transport unit tests
npm run build    # Production bundle (ludo-lab/dist/)
```

## Isolated Module Layout
- [`ludo-lab/src/ludo/ludoBoard.js`](../ludo-lab/src/ludo/ludoBoard.js) — exact 15×15 Indian Ludo board coordinates, safe squares, stack offsets.
- [`ludo-lab/src/ludo/ludoEngine.js`](../ludo-lab/src/ludo/ludoEngine.js) — pure JSON-serializable state machine (`createGameState`, `applyDiceRoll`, `applyTokenMove`, `skipCurrentTurn`, `chooseBotMove`, `serializeGameState`, `restoreGameState`).
- [`ludo-lab/src/ludo/ludoTransport.js`](../ludo-lab/src/ludo/ludoTransport.js) — transport contract (`subscribe`, `sendAction`, `sendReaction`, `destroy`) with `createLocalLudoTransport` for standalone testing.
- [`ludo-lab/src/ludo/ludoSounds.js`](../ludo-lab/src/ludo/ludoSounds.js) — standalone Web Audio SFX + haptics (never touches `src/utils/sounds.js`).
- [`ludo-lab/src/ludo/LudoBoard.jsx`](../ludo-lab/src/ludo/LudoBoard.jsx), [`LudoDice.jsx`](../ludo-lab/src/ludo/LudoDice.jsx), [`LudoGame.jsx`](../ludo-lab/src/ludo/LudoGame.jsx), [`ludo.css`](../ludo-lab/src/ludo/ludo.css) — reusable animated UI (`Lobby → Play → Victory`) with Chat-Width embed preview toggle.

## How to Plug into JDLX Chat Rooms Later
1. Copy `ludo-lab/src/ludo/` into `src/games/ludo/`.
2. **Server authority (recommended)**: Port `ludoEngine.js` rules + RNG to the Python backend so players cannot spoof dice values. Store the JSON snapshot per `room_id` / `match_id`.
3. **Swap only the transport**: Implement `createChatRoomLudoTransport(roomId)` using the same contract (`getState`, `subscribe`, `sendAction`, `sendReaction`, `destroy`) backed by your chat WebSocket/REST room endpoint and `LUDO_PROTOCOL_EVENTS`.
4. **Mount lazily inside chat**:
   ```jsx
   <LudoGame
     transportFactory={() => createChatRoomLudoTransport(activeRoomId)}
     onBack={closeLudoSheet}
   />
   ```
5. Send a compact `"Join Ludo Match"` card in the room containing only `match_id` (no credentials or private user data), and enforce turn ownership by matching `localUserId === activePlayer.id`.
