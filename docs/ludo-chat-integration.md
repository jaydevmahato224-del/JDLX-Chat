# Ludo in JDLX Chat

Open a direct or group conversation, open attachments and select **Ludo**. A direct room has two seats. Groups support up to six seats. The host can add or remove bots and start a match. The admin Games switch pauses new matches. Existing matches can finish.

## Resuming after an interruption

- **Online**. Use **Resume Ludo** in the chat list or open the live bar in the original room. The shortcut only appears for a verified, joined match in a visible, unlocked chat. A minimized match keeps running. If the turn timer is enabled, time away still counts. The host can end the match for everyone after confirmation.
- **Offline practice**. Open Ludo in the same chat and select **Resume Offline Practice**, then choose **Resume Practice**. Each roll, move and timeout is stored on this device before animations finish. The practice timer restarts for the restored phase. Starting over asks before replacing the saved game. Finishing clears the save. Clearing browser or app storage also clears offline games.
- **Standalone lab**. The lab keeps an independent practice save. It shares the Buddy SVG with the web app. Install the dependencies in both projects before building the lab.

## Implementation

The online UI lives in `src/games/ludo/LudoRoomModal.jsx`. The API uses `/api/chat/rooms/<room_id>/ludo`. The server in `backend/chat_routes.py` checks room access and applies the rules from `backend/ludo_engine.py`. It stores one current match per room in `official_chat_ludo_matches`. A write checks both the match ID and version so that stale moves and timer callbacks cannot overwrite a rematch. Room events prompt refreshes, with polling while the board is open. The local shortcut stores only the room and match identifiers for the current account. The server supplies the complete board and turn.

Practice uses `LudoGame.jsx`, `ludoTransport.js` and `ludoRecovery.js`. The game saves are scoped to the account and room. Keep the lab copy in sync when changing practice rules or UI.

## Checks

Run from the repository root.

```bash
npm test
npm run build
npm --prefix admin-panel run build
npm --prefix ludo-lab run build
npm --prefix ludo-lab run dev
```

The lab runs on port 5180. For isolated backend tests, use the local test database configuration and run `python3 -m pytest -q backend/tests/test_ludo_rooms.py backend/tests/test_admin_mail_and_games.py`.

For manual checks, reload during a pending roll and during a token hop. Check that a move resolves once. Test host and guest views, reconnection after a turn expires, host closure, a rematch, and account switching. Verify that hidden, locked and blocked chats never expose a resume shortcut.
