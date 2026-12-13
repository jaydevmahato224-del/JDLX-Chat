# Encrypted chat history

The PWA and Capacitor client use the same local history implementation. Each signed-in account has its own non-exportable AES-GCM key in IndexedDB on that installation. Messages, titles, attachment URLs and binary files are encrypted. The account, room and message indexes remain visible to the database. The existing small first-paint cache and the read and delivery indicators are independent of the history store.

## Save and cleanup

- Each successful send, edit, history page and events response can start a background save. Opening an older page saves the messages on that page. The client does not pre-download unseen rooms.
- A receipt requires an unlocked message, a persisted identity, a committed transaction and successful authenticated decryption of the saved content. Attachments also need a matching SHA-256 digest from the server. Failed writes, missing files, locked messages and older client versions cannot authorize automatic cleanup.
- The authenticated save endpoint accepts up to 100 versioned receipts per request. It identifies a device by its refresh session family. A token refresh keeps the same family. Separate active logins count separately. Every current member must have an active family, and every active family must have confirmed the same version. Edits invalidate earlier receipts.
- Cleanup runs when saves are processed and checks up to 100 eligible messages in the room. The existing 24-hour minimum age still applies. There is no deadline for cleanup in an inactive room. Only message bodies and unreferenced uploaded files are removed. Message positions, reply references, reactions and receipt metadata remain. A forward or a saved memory may still reference a file.
- Explicit deletion, disappearing messages, per-user clears, leaving a group and account deletion retain their own rules. An authenticated server tombstone takes precedence over the local copy. A broadcast alone cannot erase a stored file.

## Device limits

A Recovery PIN can unlock an identity on another device. It cannot transfer the local history database. Manual logout and an explicit identity reset erase local history. Session expiry preserves it. Clearing site or app storage, browser eviction or losing a device can permanently remove the last copy. The client requests persistent storage where supported. There is no independent cloud backup or automatic recovery of content already removed from the server.

## Rollout and checks

Deploy the backend schema and routes before distributing either client. Avoid rolling back to a backend that purges messages on fetch. When investigating a problem, disable automatic cleanup first and leave existing rows and device databases intact.

Run the frontend tests with `npm test`. Backend coverage includes `test_mailbox_purge.py`, `test_media_formats.py`, `test_message_idempotency.py` and `test_clear_lifecycle.py`. Use isolated test accounts on separate installations to verify delayed receipts, concurrent sends, offline pagination, reopening attachments after cleanup and forwarding to another room before release.
