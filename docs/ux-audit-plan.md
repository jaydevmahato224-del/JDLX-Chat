# JDLX Chat — UI/UX Audit & Optimization Plan

Date: 2026-12-10 · Baseline: `037d320` (main, clean tree)
Scope: frontend organization only. No backend/API/schema changes, no business-logic
changes, no feature removal (deduplication only where the feature stays reachable
from a canonical surface), no design/theme/animation changes.

## Audit method

- Static inventory of shell, navigation, settings drawer, contact hub, chat
  interactions (code-level, file:line evidence in the working notes).
- Runtime measurement (headless Chrome + CDP) of all public routes at
  320/360/390/768/1280 widths: **zero horizontal overflow everywhere**.
- Post-login surfaces audited statically (no test session available in this
  environment); flagged below as device spot-check items.

## Baseline

- JS tests 116/116, backend 213 passed (targeted reruns after), lint 0 errors,
  production build + APK rebuilt from `037d320` tree.
- Layout shell is sound: `min-w-0`/`flex-1`/`truncate` patterns are consistent;
  dialogs use `w-full max-w-*` inside padded parents; internal scroll panes are
  the intended scrolling model (body never scrolls).

## Findings (grouped)

### F1. Breakpoint dead zone 640–767px (IMPLEMENT)
Header clusters switch at `sm` (640) while panes/FAB/back switch at `md` (768).
In 640–767px the desktop header (no overflow menu) shows with the single-pane
mobile layout: Ghost/Memories/Reconnect/Call History vanish from the header and
chat header shows desktop-only buttons next to mobile-only patterns.
**Fix:** align header clusters and chat-header button visibility to `md`, so
640–767px gets the mobile cluster (with overflow menu) matching the single-pane
layout, and ≥768px gets the desktop inline cluster with dual panes. Pure
class-name changes, no handler changes.

### F2. Same ⋮ icon, two behaviours in chat header (IMPLEMENT)
Desktop ⋮ opens Contact Info directly; mobile ⋮ opens a menu. Rename-by-icon:
desktop button gets the `Info` icon (matching the mobile menu's first item).
No behaviour change.

### F3. Friends-menu Auto-Delete targets the wrong chat (IMPLEMENT — remove item)
The Friends-tab menu's "Auto-Delete Messages" opens the disappearing modal for
`activeConversation`, which may be a different chat than the list context (or
none). The feature remains reachable from Contact hub, FriendQuick sheet,
header timer pill and mobile chat menu. Removing the misleading entry is a
dedupe, not a feature removal.

### F4. Friends-menu sort selections don't close the menu (IMPLEMENT)
All sibling items close on select; sort items don't. Add the same close call.

### F5. Add Friend entry points land on inconsistent tabs (IMPLEMENT)
Header/FAB/banner entries open Add-Friend modal without resetting the tab, so it
reopens on the last-used tab (often Invite). Header buttons get the same
explicit `search` tab reset the FAB already does. Requests tab keeps its
explicit entries (banner/Friends menu).

### F6. Profile drawer duplication & misplacement (IMPLEMENT, one surface)
Tab 2 (Settings) and Tab 3 (Security & Data) duplicate verbatim blocks:
Recovery PIN card, Clear Cache card, and the Help/LogOut/Delete block.
Canonical homes chosen: Recovery PIN stays in **Security & Data**; Clear Cache
stays in **Settings → Storage & Data**; Sign-out block stays in **Settings**.
Duplicated copies removed (features remain reachable in the same drawer).
Also: the "App Settings — All Settings" CTA card sits inside the Profile edit
form between avatar and name fields; move it below the Save button.
And: Tab 2's "Active Chat: {name}" destructive grid (Pin/Clear/Block/Report)
duplicates ContactInfo's destructive list + FriendQuick actions; remove the
Profile copy — per-chat actions keep their canonical home in Contact Info.

### F7. Contact hub duplicated Starred row (IMPLEMENT)
Starred Messages exists as a quick tile and again as a hub row in the same
modal. Remove the hub row; tile remains.

### F8. Long-press menu: media Download undiscoverable (IMPLEMENT — small addition)
Photo/voice/video download is buried in the lightbox (or impossible for voice).
Add a "Download" item for media messages reusing the existing
`handleDownloadMedia` path (already gated off in protected chats), placed after
Copy Text. Media *forwarding* stays unavailable: it needs a download →
re-encrypt → re-upload pipeline = new feature + backend-adjacent work, out of
scope for an organization pass (reported, not implemented).
Also gate "Delete for me" off for already-deleted messages (dead-weight item;
unsent-optimistic cancel path preserved).

### F9. Evaluated, intentionally unchanged
- Long-press menu order (Reply, Forward, Copy, Edit, Star, Memories, Delete…):
  Copy stays 3rd for both own/peer messages — moving Edit up would break that
  stability. No change.
- Recurring entry points (Add Friend ×many, Contact Info ×4, Mute ×4):
  mobile/desktop conventions vary; collapsing them risks discoverability loss
  for existing users. Only exact duplicates within one surface (F6/F7) removed.
- Switch-style inconsistency (4 toggle variants), icon overloads (⋮, Lock,
  Bell/BellOff), group-picker without search, camera tile, reaction picker
  expansion, quote-jump, message info: all require new components/features or
  visual redesign — out of scope under the strict rules; listed as conflicts
  for a future dedicated pass.
- Breakpoint for emoji-category labels and other `hidden sm:` micro-labels:
  left as-is (content remains accessible via icons).

## Implementation order (each verified with lint + tests + build before next)

1. Batch A — headers/breakpoints/menus (F1, F2, F3, F4, F5)
2. Batch B — Profile drawer dedupe + CTA move (F6)
3. Batch C — Contact hub dedupe (F7)
4. Batch D — Long-press menu Download + delete gate (F8)
5. Phase 4/5 — integration + regression (full suites, build, APK, CDP re-measure)

## Risks

- Batch B deletions must not orphan handlers/state used elsewhere (lint +
  manual reference check per block).
- Breakpoint changes affect 640–767px devices only; verify no duplicate
  buttons appear at any width (clusters are mutually exclusive by class).
- All batches are pure JSX/class/handler-placement changes; no store, API,
  or backend edits.

## Implementation outcome (2026-12-10)

- Batch A done: header clusters + chat-header buttons aligned to `md`
  (640–767px now gets the mobile cluster with overflow menu, matching the
  single-pane layout); desktop chat-header ⋮ replaced with `Info` icon;
  Friends-menu Auto-Delete item removed (wrong-target entry; feature kept in
  Contact hub / FriendQuick / header pill / mobile menu); sort selections now
  close the menu; header Add-Friend buttons reset the modal to the `search`
  tab like the FAB/banner entries.
- Batch B done: Profile-tab CTA card moved below the Save button (still
  Profile-tab only); duplicated blocks removed — Settings "Active Chat"
  grid, Settings Recovery-PIN shortcut, Security Clear-Cache duplicate,
  Security Sign-Out duplicate. Canonical copies remain (ContactInfo hub for
  per-chat actions, Security tab for Recovery PIN, Settings for cache +
  sign-out). One orphaned derived value (`isActiveRoomPinned`) removed.
  Audit also caught and fixed a JSX nesting break from the hub Starred
  deletion (wrapper close eaten) before any build shipped it.
- Batch C done: Contact hub duplicate Starred card removed (tile kept).
- Batch D done: long-press menu gains Download for media messages via the
  existing download handler (hidden in protected chats, like Copy);
  "Delete for me" hidden once a message is already deleted (unsent-cancel
  path preserved).
- Verification: lint 0 errors; JS tests 116/116; web build passes; APK
  rebuilt and contents verified; public routes re-measured at
  320/360/390/768/1280 — still zero horizontal overflow.
- Unverified (needs a real signed-in session): post-login screens at
  runtime (header breakpoint behaviour at 640–767px, drawer flows, hub
  deletions) — statically audited and build-verified only. Spot-check list
  for the device pass is in the final chat report.
- Deferred/conflicts (require design or feature work beyond organization):
  media forwarding pipeline, group-picker search, camera tile, reaction
  picker expansion, quote-jump, switch-style unification, icon-overload
  redesign, desktop chat overflow menu parity.
