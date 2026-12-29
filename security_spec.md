# Firestore Security Specification

## Data Invariants
1. Every document under `/users/{userId}` contains private PII (`email`, `displayName`) and is readable/writable strictly by `request.auth.uid == userId`.
2. Listing `/users` is forbidden so no user can enumerate other users' profiles or emails.
3. Every saved trip under `/users/{userId}/trips/{tripId}` must belong to `userId` (`ownerId == userId == request.auth.uid`), reference an existing parent profile document on `create`, and enforce strict ID, string-size, numeric-range, and key allowlists.
4. `uid`, `id`, `ownerId`, and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.
5. No client-writable `role` or `isAdmin` field exists on profiles.

## Dirty Dozen Attack Checks
1. Unauthenticated read of `/users/u1` -> DENIED (`request.auth != null`).
2. Cross-user read of `/users/u2` by `u1` -> DENIED (`request.auth.uid == userId`).
3. Collection list on `/users` by `u1` -> DENIED (no `allow list` on `/users`).
4. Shadow field injection (`isAdmin: true`) on `/users/u1` create -> DENIED (`hasOnly`).
5. UID spoofing (`uid: "u2"`) on `/users/u1` create -> DENIED (`data.uid == request.auth.uid`).
6. Fake negative `plansCount: -5` -> DENIED (`plansCount >= 0`).
7. Client-forged `createdAt` timestamp -> DENIED (`createdAt == request.time`).
8. Invalid path ID containing spaces/1KB string -> DENIED (`isValidId`).
9. Orphaned trip create without matching `ownerId == userId` -> DENIED.
10. Cross-user list on `/users/u2/trips` by `u1` -> DENIED (`isOwner(userId) && resource.data.ownerId == request.auth.uid`).
11. Mutating `ownerId` or `createdAt` during trip update -> DENIED (`affectedKeys().hasOnly(...)` + immutability check).
12. Value poisoning (`title` as boolean or > 180 chars) on trip update -> DENIED (`isValidSavedTrip(incoming())`).
