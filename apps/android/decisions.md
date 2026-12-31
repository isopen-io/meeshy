# Meeshy Android — Architectural Decision Records

Key architectural choices for the native Android rebuild, each with context,
rejected alternatives, and consequences. Companion: `ARCHITECTURE.md`.

Format: every record is dated; status is `accepted` unless noted.
Newer records may live one per file under `decisions/` (#7711).

---

## ADR-001 — Native Android, Kotlin + Jetpack Compose
**Date:** 2026-05 · **Status:** accepted

**Context.** Rebuild a 673-file SwiftUI app as a first-class Android app.

**Decision.** 100 % Kotlin, Jetpack Compose (Material 3), single-Activity.

**Rejected.** Flutter / React Native / KMP-shared-UI — none give native
fidelity, the platform-API depth (Telecom, WorkManager, Media3, RenderEffect)
the feature set needs, or the charte-graphique control required.

**Consequences.** Full access to AndroidX; Compose recomposition model drives
the performance strategy; the iOS SwiftUI structure maps cleanly to Compose.

---

## ADR-002 — `minSdk 26`, `targetSdk 35`
**Date:** 2026-05 · **Status:** accepted

**Context.** API floor vs. reach vs. modern-API availability.

**Decision.** `minSdk 26` (Android 8.0). `targetSdk 35`.

**Rejected.** `minSdk 21/23` — would force desugaring of features used heavily
(notification channels, `java.time`, foreground-service typing, adaptive icons,
crypto) and lose >99 %-reach modern APIs for negligible extra audience.

**Consequences.** Notification Channels, `java.time`, `ConnectionService`,
`EncryptedSharedPreferences`, adaptive icons available without shims.

---

## ADR-003 — Module graph: SDK split + feature modules
**Date:** 2026-05 · **Status:** accepted

**Context.** iOS is a dual-target SDK (`MeeshySDK` + `MeeshyUI`) plus an app
with 2840-/2400-LOC god objects.

**Decision.** `:sdk-core` (domain/repositories) + `:sdk-ui` (design system) +
14 `:feature:*` + `:app` + `:core:navigation` + `:core:common`. Per the SOTA
review (§6.1) the data SDK is **split** so it is not a module-level monolith:
`:core:network`, `:core:database`, `:core:datastore`, `:core:crypto`.
No feature→feature edges except the four listed in ADR-033, enforced by
`scripts/check-feature-edges.sh` (no `build-logic/` convention plugin exists);
`:core:crypto` isolated as a small audit surface.

**Rejected.** (a) Single `:app` module — re-creates the god-object problem,
slow incremental builds. (b) Pure Clean-Architecture 3-module-per-feature —
ceremony disproportionate to team size. (c) Everything in one `:sdk-core` —
that *is* the 2840-LOC god object at module granularity (review §6.1).

**Consequences.** Parallel builds, enforced boundaries, the SDK stays
publishable (`explicitApi()`); crypto has a contained review surface. ~22 build
files — kept DRY via `build-logic/` convention plugins + version-catalog bundles.

---

## ADR-004 — Room as the single source of truth
**Date:** 2026-05 · **Status:** accepted

**Context.** iOS runs a **dual** persistence pipeline — GRDB stores *and* a
parallel `CacheCoordinator`, hand-synced (audit part-06, explicit tech debt).

**Decision.** One Room database is the SoT. Repositories expose `Flow` from Room
queries; network and sockets write **into** Room; the UI only ever observes Room.

**Rejected.** Replicating the dual store; SQLDelight (Room has tighter Paging 3 /
Compose / Hilt integration and is the platform default).

**Consequences.** No dual-write reconciliation bugs; CQRS-ish flow; Room `Flow`
removes the iOS need for a `NotificationCenter` DB-change relay.

---

## ADR-005 — Cache-first SWR as shared infrastructure
**Date:** 2026-05 · **Status:** accepted

**Context.** The audit names cache-first SWR the most important pattern to port
(part-01) — it is what makes the app feel instant.

**Decision.** A `CacheResult` sealed class (`Fresh`/`Stale`/`Expired`/`Empty`) +
`CachePolicy` + a `cacheFirstFlow {}` primitive in `:sdk-core`. Stale is served
immediately; skeletons appear only on `Empty`; network failure never clobbers
cached data.

**Rejected.** Per-screen ad-hoc caching (iOS inconsistency: `BlockedUsersView`/
`BookmarksView` skip it — part-07); the Store5 library (a hand-rolled primitive
on Room is smaller and exactly fits the four-state contract).

**Consequences.** Every list/detail repository is uniform and testable; this is
the first thing built in Phase 3.

---

## ADR-006 — One offline outbox + WorkManager
**Date:** 2026-05 · **Status:** accepted

**Context.** iOS fragments offline writes into `OfflineQueue` + `OutboxFlusher`
+ `SettingsActionQueue` + `RetryEngine` + `StoryPublishQueue` (audit part-16).

**Decision.** ONE Room `outbox` table + a `WorkManager` `OutboxFlusher` (FIFO,
exponential backoff, `Exhausted` ×5, in-queue coalescing). `clientMutationId`/
`clientMessageId` formats are **byte-identical to iOS/gateway** (wire contract).

**Rejected.** Multiple specialised queues; a foreground service for flushing
(WorkManager with an expedited connectivity-constrained job is the idiomatic,
battery-friendly choice).

**Consequences.** Optimistic UI everywhere with a single rollback mechanism (the
outcome `SharedFlow`); crash-safe boot recovery resets `Inflight` → `Pending`.

---

## ADR-007 — Hilt for dependency injection
**Date:** 2026-05 · **Status:** accepted

**Decision.** Hilt. iOS `*Providing` protocols → Kotlin interfaces bound in Hilt
modules; **every** service gets an interface (some iOS services lacked one).
Dispatchers are injected.

**Rejected.** Koin (less compile-time safety); manual DI (does not scale to ~17
modules).

**Consequences.** Uniform test fakes; `@Singleton` replaces iOS `.shared`.

---

## ADR-008 — UDF: one `UiState` + `StateFlow` per screen
**Date:** 2026-05 · **Status:** accepted

**Context.** iOS scatters many `@Published` properties, triggering broad
re-renders; some screens hoard 15–40 `@State` network buffers (audit part-02/12).

**Decision.** One immutable `UiState` data class per screen, exposed as
`StateFlow`; a single `onEvent(UiEvent)` sink; one-shot `UiEffect` via Channel.

**Rejected.** Many independent flows per screen; raw `mutableStateOf` in
ViewModels.

**Consequences.** Predictable recomposition; trivially testable ViewModels.

---

## ADR-009 — Compose `LazyColumn` for hot lists (with a documented escape hatch)
**Date:** 2026-05 · **Status:** accepted

**Context.** iOS drops to `UICollectionView` for the message list and feed
(precomputed heights, diffable data sources) for zero dropped frames.

**Decision.** Default to Compose `LazyColumn`/`LazyVerticalGrid` with stable
`key`s, `contentType`, `@Immutable` item models, and Paging 3. A
`RecyclerView`-via-`AndroidView` escape hatch is documented but adopted **only**
if a profiler proves jank on a specific list.

**Rejected.** Porting the dual renderer (iOS itself flags this as debt — part-07
has two parallel renderers with divergent models); a `RecyclerView`-first design
(fights the Compose-everywhere choice without evidence).

**Consequences.** One renderer per list; performance defended by skippability +
Paging, verified with Compose compiler metrics in CI.

---

## ADR-010 — Type-safe Navigation-Compose, single Activity, overlay layer
**Date:** 2026-05 · **Status:** accepted

**Decision.** Navigation-Compose with `@Serializable` type-safe routes; one
Activity; floating UI (feed, radial menu, call pill, toasts) in a Compose
overlay layer above the `NavHost`.

**Rejected.** Multi-Activity; Fragment nav; iOS-style stringly-typed routes
(fragile — audit part-02).

**Consequences.** Compile-checked navigation args; `CompositionLocal` removes
the iOS "sheets don't inherit EnvironmentObject" pitfall.

---

## ADR-011 — Adaptive layout from day one (phone / tablet / foldable / ChromeOS)
**Date:** 2026-05 · **Status:** accepted

**Context.** iOS ships an `iPadRootView` two-column layout (audit part-13);
Android must run well — not just run — on tablets, foldables and ChromeOS.

**Decision.** `:app` hosts a `NavigableListDetailPaneScaffold` driven by
`WindowSizeClass`: single-pane on compact, two-pane list-detail on medium/
expanded. Foldable posture via `WindowLayoutInfo`. One binary.

**Rejected.** Phone-only first (Google Play large-screen requirements + the iOS
parity goal make adaptivity non-optional); a separate tablet build.

**Consequences.** Screens are designed pane-aware from the start; no late retrofit.

---

## ADR-012 — Android only; no Compose Multiplatform / desktop target
**Date:** 2026-05 · **Status:** accepted

**Context.** Could `:sdk-core` be Kotlin Multiplatform to enable a future
Compose-Desktop client?

**Decision.** Android only. `:sdk-core` stays an Android library (AndroidX deps
allowed). No KMP, no desktop target.

**Rejected.** KMP-ready `:sdk-core` — would constrain the data layer (no direct
AndroidX/Room/WorkManager use) for a desktop client that is out of scope. Windows
WSA is discontinued; ChromeOS/Android-16 desktop mode already run the Android app.

**Consequences.** Simpler, idiomatic Android data layer. Revisit only if a
desktop client is ever scoped.

---

## ADR-013 — At-rest storage security
**Date:** 2026-05 · **Status:** amended (E2EE protocol split out to ADR-018)

**Context.** iOS debt: tokens in `UserDefaults`; a conversation PIN hashed with
bare SHA-256; SSRF-relevant media-URL handling (audit part-04/06/15/16). The
SOTA review (§1) noted "AES-GCM / SQLCipher" was under-specified and that FTS5
over a per-column-encrypted store is intractable.

**Decision.** Auth tokens in `EncryptedSharedPreferences` / Android Keystore from
day one, per-user namespaced. Sensitive Room data encrypted with **SQLCipher
(whole-DB)** — chosen over per-column AES-GCM because FTS5 search (ADR-017)
must keep working; the SQLCipher key lives in the Keystore. Conversation PIN via
a salted slow KDF (**Argon2**). Per-user cache namespacing + a provably complete
wipe on logout/account-switch (ARCHITECTURE §18). SSRF guards on media-URL
resolution retained. TLS 1.3 + **certificate/SPKI pinning** (OkHttp
`CertificatePinner`) on the gateway and key-distribution endpoints.

The **E2EE protocol** (pairwise, group, multi-device) is no longer part of this
ADR — see **ADR-018**; key backup see **ADR-019**; call media see **ADR-020**.

**Rejected.** Plain `SharedPreferences` for tokens; per-column AES-GCM (breaks
FTS5); no certificate pinning ("we have E2EE" — but the metadata and
key-distribution channels still need defence in depth).

**Consequences.** At-rest hygiene is correct from the first commit; the hard
E2EE protocol questions are escalated to dedicated, reviewable ADRs.

**Amendment (2026-11, #15880 — SQLCipher shipped).** `meeshy.db` is a SQLCipher
database (`net.zetetic:sqlcipher-android`). The key is 32 random bytes held in the
Keystore-backed `SecureStore` (`@DatabaseKeyVault`, account `meeshy.database`) and handed
to SQLCipher as a raw key (`x'<hex>'`, no PBKDF2 per open). It is read by
`DatabaseOpener` before the first open, on the thread that builds the `MeeshyDatabase`
singleton (see the counter-audit amendment below). An existing plaintext install is migrated then by
`sqlcipher_export` into `meeshy.db.enc.tmp`, verified (user_version + row counts of
the durable tables: outbox, media_blob, tus_upload_checkpoint, ...), then swapped in;
the plaintext copy (`.plain.bak`) is deleted last, and an interrupted run resumes from
what the disk shows (`PlaintextMigrationPlan`). The FTS projection is dropped before
the export and rebuilt by `SearchIndexSchema.ensure` on open (superseded below: only
`message_fts` is dropped, from the copy). Key loss (Keystore invalidated, reinstall,
biometric change, data cleared) is detected: an encrypted file in front of a new key
(`KeyLossPolicy`) is purged; a file SQLCipher reports as "not a database" with the key
it has (`isReadable`) is salvaged then quarantined like any corruption (at most two
`.corrupted.<ts>` copies, encrypted, removed at logout). A cold start, never a crash.

**Amendment (2026-11, #15880 — adversarial audit of PR #15908).** SQLCipher is pinned
at **4.6.1 or later**: its native libraries are 16 KB-aligned (`LOAD` 0x4000; 4.5.6 was
0x1000, refused by Google Play with `targetSdk 36` and an `UnsatisfiedLinkError` on
16 KB-page devices). A failing encrypted start never crash-loops and never falls back
to plaintext: `DatabaseOpener` runs the bootstrap first and catches its failure — a
still-plaintext file that a corruption prevents from exporting is salvaged,
quarantined and recreated encrypted; any other failure (disk, vault that does not
return the key, missing native library) opens the database **in memory** for this
launch, leaves the file untouched, and the next launch retries. A key is created only
when the vault says it is ABSENT, or after it was recreated with certainty
(`acknowledgeRecovery` then an absent read); an unreadable or malformed entry is never
overwritten (`DatabaseKeyUnavailableException`). An unreadable file header is
`UNAVAILABLE`, never `TRUNCATED`, and is never purged. The salvage reads the encrypted
primary through SQLCipher with the key (outbox, `pending_ids`,
`e2ee_plaintext_erasures`). No fallback database is written any more (it would be
plaintext): a refusing disk leads to the in-memory database; a fallback left by an
older build is adopted then deleted. `onCorruption` is relayed to Room's callback by
our own helper (SQLCipher's `SupportHelper` drops it), so the corruption marker is set
again. The `ATTACH … KEY` of the export binds the path and the key as parameters: the
key never appears in SQL text. Bootstrap events reach `DatabaseInitDiagnostics`, and a
purge degrades `StorageHealth` (`key-lost`). Limits: no JVM build of SQLCipher exists
(the AAR ships bionic `.so` only), so the unit tests use a stand-in engine; the real
format is proved only by a manual or instrumented run.

**Amendment (2026-11, #15880 — counter-audit).** The key lives in its own vault,
`meeshy_database_key` (`@DatabaseKeyVault`), whose file is deleted and recreated only
after a durable failure proven over three consecutive launches carrying a permanent
signature (`AEADBadTagException`, `KeyPermanentlyInvalidatedException`) —
`DurableFailureGate`. Before this, one transient `open()` failure of the shared
`@SecretVault` (a `KeyStoreException` at boot) deleted the vault, the key read back
absent, and `KeyLossPolicy` purged the database, outbox included. A key the vault does
not return (malformed, entry that throws) is replaced only when no file depends on it
(plaintext or absent database, no encrypted copy awaiting verification): the plaintext
database is then encrypted instead of staying on disk forever; in front of an encrypted
file it is kept and the launch opens in memory. The salvage never creates nor writes a
key (`DatabaseKeyProvider.existingOrNull`). A verification that throws deletes the
encrypted copy, so the next launch restarts from the plaintext backup instead of
replaying the same failure. **Known limit, not solved here:** the bootstrap (Keystore
read and, on the first launch after the update, the full `sqlcipher_export` plus its
verification) runs inside the `@Provides` of `MeeshyDatabase`, on whichever thread first
injects it — the main thread when `MeeshyApplication` field injection reaches it — so
the migration of a large plaintext database is an ANR risk. Moving the first
construction off the main thread, a consented reset for an encrypted database whose key
is unusable, and an instrumented run of the real engine (raw-key `ATTACH … KEY ?`) are
tracked as follow-up issues.

**Amendment (2026-11-04, #15880 — second counter-audit).** (1) **The real engine is
exercised on a device.** `SqlCipherOnDeviceTest` (`core:database` androidTest) runs the
production opener (`DatabaseModule.encryptedOpener`) against the native SQLCipher 4.6.1:
a current-version plaintext database with a pending outbox row is exported (`ATTACH …
KEY ?` with the raw key bound as text, `sqlcipher_export`), verified, swapped, then
reopened by Room's helper (byte-array key) with an identical outbox; a wrong key yields
`SQLITE_NOTADB`, classified as a corruption. It runs on an x86_64 emulator in the
`android-sqlcipher-device.yml` workflow (kept apart from `android.yml`, which stays the
exact mirror of `meeshy.sh check`). (2) **A nearly full disk no longer costs the
database.** The export doubles the database's footprint; when the free space is below
`requiredFreeBytes` (database + WAL + max(10 %, 4 MiB)), the migration is deferred and
the file, ALREADY plaintext on disk, opens as is through the SQLCipher helper with an
empty passphrase (no codec) — nothing new is written in plaintext, the cache and the
outbox stay usable, and the next launch retries (`encryption-deferred:disk-full` in the
diagnostics). This is the single, narrow exception to "never a plaintext fallback". A
lone plaintext backup is moved back first, so Room never creates an empty database next
to it. (3) **No plaintext copy survives a prepare.** Plaintext quarantines (left by a
build before encryption, or by a corrupt plaintext file the export could not read) are
deleted with their side files at every bootstrap run; encrypted quarantines stay.
(4) **The search index of conversations survives the migration.** The plaintext source
is never modified any more: `sqlcipher_export` copies rows with `INSERT … SELECT`, which
renumbers the implicit `rowid` of `messages` that the external-content `message_fts` is
keyed on, so only that index (and its triggers) is dropped, from the encrypted COPY on a
fresh connection, and rebuilt by `ensure`; `conversation_fts`, standalone, is kept.
(5) **An in-memory launch shows the pending outbox.** When the encryption cannot be set
up, the outbox, `pending_ids` and `e2ee_plaintext_erasures` of the file on disk are read
read-only into the in-memory database: a pending send stays visible and leaves with its
original `cmid`, which the gateway deduplicates (`conversationId` + `clientMessageId`)
when the on-disk row is replayed after a later successful migration. (6) **More durable
vault failures are recognised** by `DurableFailureGate` (still over three consecutive
launches): a Tink keyset that no longer decodes (`InvalidProtocolBufferException`), a
key blob the Keystore refuses (`Invalid key blob`, `INVALID_KEY_BLOB`) and a master key
that "exists but is unusable". (7) **Corrections.** `DatabaseKeyProvider.destroyKey()` has
no production caller: logout clears the tables and the leftovers, it does not change the
key. A key written as REGENERATED before its purge, if the process dies in between,
makes the next launch read it as EXISTING in front of a file encrypted by the old one:
`isReadable` sees "not a database" and the file is quarantined (encrypted, at most two
copies) rather than purged as `key-lost` — the outcome (cold start) is the same.
**Still open:** a vault failure that no signature recognises still leaves an encrypted
database in memory until the consented reset (follow-up), and the degraded screen does
not yet name the cause of an in-memory launch.

**Amendment (2026-11-04, #15880 — third counter-audit, emulator run 41818032184).**
(1) **The migration now runs on the real engine.** `Engine.export` opened the plaintext
database `OPEN_READWRITE` only; an attached database inherits the connection's flags, so
`ATTACH … AS encrypted KEY ?` could not create the copy (`unable to open database`) and
every migration failed into memory (`encryption-unavailable:defect`). The plaintext
connection now opens `OPEN_READWRITE | CREATE_IF_NECESSARY`, with an inert error handler
on every maintenance connection (a corruption met there throws, it never deletes the
file). (2) **No SQLCipher statement swallows its failure.** `rawExecSQL` ignored
execution errors, so an aborted `ATTACH` or `sqlcipher_export` passed for a success and a
corrupt plaintext database never reached its encrypted re-creation. Every statement goes
through `execSQL` or a compiled statement (`simpleQueryForString` for the export), which
throw; `SqlCipherExportGuardTest` forbids `rawExecSQL` in the module, and the emulator
bench proves "corrupt plaintext → export throws → quarantine → encrypted re-creation, no
plaintext copy left". (3) **What an in-memory launch settles is not replayed by the
disk.** The in-memory database receives a COPY of the on-disk outbox, which the file
keeps. `DiskOutboxSettlement` watches the in-memory outbox (Room invalidation): a row
from the disk that leaves it (delivered, withdrawn, discarded) or whose cancellation is
requested is written to `meeshy.db.outbox-settled` (client `cmid`s only, no content); the
next on-disk open deletes those rows, then the register; a further in-memory launch does
not copy them. Known limit: a row settled in the last instants of a killed process,
before the register is written, stays replayable. (4) **The plaintext deferral is
bounded and signalled.** A deferred launch WRITES plaintext (cache, new messages,
outbox). Each deferral is counted next to the database (`meeshy.db.encryption-deferrals`),
logged (`encryption-deferred:disk-full,launch=n/3`) and degrades `StorageHealth`
(`encryption-deferred`). Beyond `MAX_DEFERRALS` (3) consecutive launches — or when the
counter cannot be written — `MigrationDeferralExhaustedException` (an unavailability)
opens the launch in memory with the on-disk outbox copied, never in plaintext; a
successful migration resets the counter. A database re-created during a deferral
(quarantine) is born ENCRYPTED: the deferral holds only while the file on disk is the
original plaintext database, and `prepare` replays otherwise.

**Amendment (2026-11-04, #15880 — fourth counter-audit).** (1) **A session closed during
an in-memory launch leaves the disk database purge-due.** The session purge empties the
OPEN database only — the memory — while `meeshy.db` still holds the leaving account's
history, and it reopened under the next account. `DatabaseLeftovers.purge` now writes a
durable marker `meeshy.db.purge-due` (temp file, `fsync`, rename, directory `fsync`; no
data) when the launch is in memory and a disk file exists. The next `DatabaseOpener.open`
applies it BEFORE anything else: it reads the plaintext erasures stamped with an account
(the rows `clearKeepingPlaintextErasures` keeps), deletes every `meeshy.db*` file (WAL,
SHM, journal, migration temp/backup, settlement register, deferral counter, corruption
marker, quarantines), opens a fresh database and reinjects those erasures. A marker is
preferred over an immediate deletion because it keeps the erasures owed to the leaving
account and holds when the key or the native library is missing at logout time. When the
file cannot be read for lack of key or disk, or cannot be deleted, the marker stays and
the disk database is NOT opened: the launch runs in memory (`purge-pending`) and copies
nothing from it. A corrupt file is deleted without its erasures (no key would read them).
If the disk refuses even the marker, the files are deleted at once — confidentiality
before the erasures. Residual: a disk that refuses both the marker and the deletion
leaves the file in place. (2) **The settlement register reflects the current queue.** A
row settled on `cancelRequestedAt` and then retried (`resetSchedule` sets it back to
`NULL`) leaves the register, so the next launch no longer deletes an explicit re-send;
the register is rewritten atomically. (3) **The export check refuses a failed count.**
`verify` compared two failed row counts as equal; a table now counts as absent, a number,
or unreadable (`DurableRowCounts`), and an unreadable count on either side rejects the
copy, while a table absent on both sides (older schema) still passes.

---

## ADR-014 — `kotlinx.serialization` with lenient, forward-compatible decoding
**Date:** 2026-05 · **Status:** accepted

**Context.** The gateway evolves and old clients persist drafts; iOS uses
pervasive defensive decoding (`id`/`_id` fallback, field-rename aliases,
optional→default promotion — audit part-15).

**Decision.** `kotlinx.serialization` with **two `Json` instances**:
- **Lenient** (`coerceInputValues = true`, `ignoreUnknownKeys = true`, defaults,
  `@JsonNames` aliases, `id`/`_id` custom serializers) — for feed/profile/social/
  message DTOs where the gateway evolves and old clients persist drafts.
- **Strict** (no coercion, explicit nulls, unknown keys rejected) — for crypto
  bundles, key material and auth tokens. Coercing a missing/malformed security
  field to a default is a downgrade attack (review §1.10).

**Rejected.** Moshi/Gson; a single strict parser (crashes on valid evolving
payloads); a single lenient parser (silently downgrades security fields).

**Consequences.** Resilient to gateway drift on data DTOs; tamper-evident on the
security boundary. Round-trip tested with real payloads; strict decoding of
crypto/auth payloads is a dedicated test gate.

---

## ADR-015 — Real-time transport & delivery doctrine
**Date:** 2026-05 · **Status:** amended (review §3), then on transport by
[2026-12-28, #26648](decisions/2026-12-28-la-socket-s-ouvre-en-websocket-et-le-long-polling-est-un-repli-26648.md):
WebSocket first, long-polling as the fallback

**Context.** iOS runs two independent sockets (message + social) forced to HTTP
long-polling — WebSocket proved unreliable *against the gateway from iOS* (audit
part-17). The review (§3) flagged that long-polling wakes the radio every
~25–30 s (a real Doze/battery cost), and that no foreground-vs-background
delivery doctrine existed.

**Decision.**
- `socket.io-client-java` ×2 (message + social) — independent reconnect, with
  full-jitter exponential backoff. ~80 event publishers collapse into
  sealed-class `SharedFlow`s; handlers write into Room; socket errors never
  force logout.
- **Transport is a *verified default*, not a locked decision.** Phase 3 begins
  with a **WebSocket-vs-long-polling spike on Android against the real gateway**.
  If WebSocket works, Android uses it (long-polling's radio penalty is not
  inherited unproven). Until then, long-polling is the safe start.
- **Delivery doctrine**: the socket is held **only while the app is
  foreground/visible**; backgrounded delivery moves to **FCM high-priority data
  messages** (notify-then-fetch). No foreground service keeps a chat socket alive.
- Single-multiplexed-socket remains open pending a gateway answer; if the
  gateway can carry both namespaces on one connection, Android multiplexes.

**Rejected.** Locking long-polling before the Android spike; holding a chat
socket in the background (Android kills it under Doze regardless).

**Consequences.** Battery cost is minimised once the spike resolves; background
delivery is designed, not emergent. ADR-015 is the most likely to be *reversed*
in practice once the spike runs.

---

## ADR-016 — Charte graphique locked + screenshot-tested
**Date:** 2026-05 · **Status:** accepted

**Context.** Preserving the Meeshy visual identity is a hard product requirement.

**Decision.** The design system (Indigo scale, `#6366F1→#4338CA` gradient,
semantic colours, theme tokens, typography, spacing, motion, the conversation
`accentColor` algorithm) is locked in `ARCHITECTURE.md §10` and lives in
`:sdk-ui`. Roborazzi screenshot tests (light + dark) are a CI gate for every
primitive and screen. No hardcoded hex in feature code.

**Mise en oeuvre (K00, #17335).** Roborazzi 1.43.1, sans son greffon Gradle, sous Robolectric 4.13 :
le catalogue du kit (`:feature:kit`, debug seulement) est la première surface photographiée. Les références
s'enregistrent par l'entrée `record_snapshots` d'`android.yml`, jamais sur un poste. Fiche :
`docs/product/kit/K00-Catalogue.md` § 11.

**Rejected.** Per-feature styling; a Material-You dynamic-colour theme (would
override the brand Indigo).

**Consequences.** Visual drift is caught mechanically; the brand is guaranteed.

---

## ADR-017 — Paging 3 for long lists
**Date:** 2026-05 · **Status:** accepted

**Context.** iOS hand-rolls `offset/pageSize/hasMore/loadMore` per screen
(audit part-18) and `MessageStore` grows unbounded (part-05).

**Decision.** Paging 3 + `RemoteMediator` (Room-backed) for the feed, search,
member and notification lists. **Caveat (review §5.1):** the chat message list
is *inverted, around-anchor and bidirectional* — Paging 3's weakest case. A
Phase-5 spike decides Paging 3 vs a hand-rolled windowed pager **for the message
list specifically**; "Paging 3 everywhere" does not apply unconditionally there.

**Rejected.** Hand-rolled pagination everywhere (memory-unbounded, repetitive);
assuming Paging 3 trivially handles the inverted anchored chat list.

**Consequences.** Bounded memory and uniform load states on standard lists; the
highest-risk list (chat) is explicitly de-risked with a spike before it is built.

---

## ADR-018 — Threat model & E2EE protocol
**Date:** 2026-05 · **Status:** accepted · **Gates:** all `:core:crypto` work

**Context.** The review (§1) found "libsignal, fail-closed" named a library, not
a protocol — and that group E2EE, multi-device E2EE and the actual server
contract were unaddressed. The iOS gateway exposes a *pairwise, non-ratcheting*
`/signal/*` model; porting libsignal onto it as-is does not yield Signal-grade
E2EE.

**Decision.**
- **Threat model**: the server is **honest-but-curious** — it stores ciphertext
  and routes messages and must not read content; it does observe metadata. A
  **network adversary** is defeated by TLS 1.3 + certificate pinning. A
  **lost/stolen device** is mitigated by at-rest encryption + Keystore + an
  optional app-lock. The server is **not** trusted with message or call content.
- **Pairwise**: X3DH + Double Ratchet via `libsignal`; prekey bundles via the
  gateway; prekey replenishment; **fail-closed**.
- **Group**: **Sender Keys** (the scheme `libsignal` provides), with a
  **re-key on every membership change**. MLS (RFC 9420) is recorded as a future
  evaluation but is out of scope for v1.
- **Multi-device**: per-device sessions (Sesame model); a per-user device list;
  a newly linked device gets a **"history starts here" boundary** (no history
  transfer in v1); `cmid` generation is device-scoped.
- This requires a **gateway protocol contract** for ratcheting prekeys, Sender-Key
  distribution and the device list — tracked as a cross-team dependency.

**Rejected.** "Adopt libsignal" as the whole design; pairwise Double Ratchet for
groups (does not scale); per-user (not per-device) sessions; MLS for v1 (large
commitment, not in `libsignal`).

**Consequences.** E2EE is a reviewable protocol, not a library reference; the
gateway contract is surfaced early; `:core:crypto` is the audit boundary.

---

## ADR-019 — E2EE key backup & recovery
**Date:** 2026-05 · **Status:** accepted

**Context.** If keys live only in the Keystore, a lost phone — or even a routine
device upgrade — loses all E2EE history. The §16/§18 logout "full wipe"
otherwise silently destroys it (review §1.5).

**Decision.** **v1 = device-local keys, no server escrow.** Consequences are made
explicit: losing the device loses E2EE history; logout/account-switch **warns
the user** that on-device messages will be removed before wiping. An encrypted
PIN-escrow backup (Signal-SVR style: secure-enclave-backed escrow) is
**roadmapped** as a follow-up, not built in v1.

**Rejected.** Silent history loss (a UX/trust failure); shipping a half-designed
escrow under time pressure (escrow is security-critical and deserves its own
design pass).

**Consequences.** A defensible, documented v1 stance; the user is never
surprised; escrow is a deliberate future decision.

---

## ADR-020 — Call media security
**Date:** 2026-05 · **Status:** accepted

**Context.** §12.2 covered call signalling but not media security. WebRTC gives
DTLS-SRTP hop-by-hop; a TURN-relayed call exposes plaintext SRTP to the relay
unless end-to-end keyed (review §1.8).

**Decision.** Call media uses **DTLS-SRTP**; the DTLS fingerprint is
**authenticated over the E2EE-protected signalling channel** so a malicious
signalling server cannot MITM it. When media is TURN-relayed, **SFrame /
Insertable Streams** end-to-end keying is applied so the relay never sees
plaintext. A safety-number verification UI + TOFU-with-change-warning is provided.

**Rejected.** Transport-only encryption (relay sees plaintext); trusting the
signalling server with the fingerprint.

**Consequences.** Calls are end-to-end confidential even through untrusted
relays; aligned with the §8 threat model.

---

## ADR-021 — Message ordering, gap detection & consistency
**Date:** 2026-05 · **Status:** accepted · **Gates:** the sync engine

**Context.** The review (§2) found the ordering domain was never named;
`createdAt` sorting reorders under clock skew; gap detection was
reconnect-timestamp-only.

**Decision.**
- **Authoritative order = a per-conversation monotonic server sequence number
  `seq`**, stored on `MessageEntity` as the **sort key**; `createdAt` is
  display-only.
- **Gap detection by `seq` continuity** (hold N, see N+2 → fetch N+1) — catches
  frames missed while connected; reconnect delta sync is a backstop.
- **Conflict policy**: server state is authoritative; optimistic client state is
  provisional and reconciled on the next authoritative read/socket event.
- **Server-time offset** computed at the socket handshake; all time-based
  deadlines (ephemeral, edit window, story/location expiry) evaluated in server
  time.
- Requires the gateway to assign/return `seq`; until then the client falls back
  to `createdAt` and the limitation is documented.

**Rejected.** `createdAt` as the sort key; reconnect-only gap detection;
last-writer-wins by client clock.

**Consequences.** Stable ordering, reliable in-band gap fill, no clock-skew
bugs; one gateway contract dependency is made explicit.

---

## ADR-022 — Observability
**Date:** 2026-05 · **Status:** accepted

**Context.** The review (§8) found observability essentially absent — a P0 gap
for a platform doing real-time messaging and calls.

**Decision.** Built before feature work scales:
- **Crashlytics** + ANR detail via `ApplicationExitInfo`.
- **Firebase Performance** + custom traces (cold start, socket-connect latency,
  message-send round-trip, frame timing).
- **Structured logging** (Timber) with **mandatory PII/plaintext redaction** — a
  logged decrypted message defeats E2EE; redaction is a security control. No
  content, tokens or keys are ever logged.
- **Correlation IDs** — `cmid`/`cid` + a trace header propagated through Retrofit
  and the socket.
- **Remote config / feature flags / kill-switches** — staged rollout of E2EE,
  calls and the story editor; a broken feature disabled without a release.

**Rejected.** Deferring observability to "after MVP" (you cannot operate or
safely roll out what you cannot see).

**Consequences.** The app is operable and incidents are diagnosable from day one;
risky subsystems ship behind flags.

---

## ADR-023 — CI/CD & release engineering
**Date:** 2026-05 · **Status:** accepted

**Context.** The review (§9) found only a local pre-commit gate — no CI/CD, no
baseline-profile generation, no benchmark gate.

**Decision.** A CI pipeline: build/test matrix; `lint` + `detekt` + `ktlint` +
Compose-compiler-metrics gates; Roborazzi screenshot gate; **`:macrobenchmark`**
running cold-start/jank checks and **generating the baseline profile in CI** (so
it never goes stale); signing/secrets management; **Play tracks** internal →
closed → open → production with **staged rollout %**; Gradle dependency
verification + Renovate dependency automation; an SBOM artifact.

**Rejected.** Treating `./meeshy.sh build && ./meeshy.sh test` as the release
process; manual baseline profiles (silently rot); unstaged production releases.

**Consequences.** Reproducible, gated releases; performance regressions caught
in CI; safe staged rollout of a large, security-sensitive app.

---

## ADR-024 — `applicationId = me.meeshy.android`, distinct de la coque Capacitor
**Date:** 2026-10-22 · **Status:** superseded par ADR-028 (#13619)

**Context.** Le dégel du 2026-10-22 remet l'app native en développement, et la coque Capacitor de `apps/web`
sert déjà Android sous `me.meeshy.app` (`apps/web/android/app/build.gradle`). Les deux déclaraient le même
`applicationId` : un appareil ne peut pas les installer côte à côte, et une fiche Play n'en porte qu'une.

**Decision.** L'app native publie sous `me.meeshy.android` (`me.meeshy.android.debug` en debug). Le
`namespace` Kotlin reste `me.meeshy.app` : c'est l'espace des classes générées (`R`, `BuildConfig`), sans
rapport avec l'identité de publication. Le renommer réécrirait des centaines d'imports pour rien.

**Rejected.** Garder `me.meeshy.app` et retirer la coque du Play Store : la coque est le chemin Android en
service. Renommer le `namespace` : c'est un coût sans effet sur l'utilisateur.

**Consequences.** Deux fiches Play, deux apps installables côte à côte. `assetlinks.json` doit recevoir les
entrées `me.meeshy.android` (empreinte de la clé Play App Signing) et `me.meeshy.android.debug`. Le projet
Firebase doit déclarer une app Android `me.meeshy.android` pour que FCM délivre ses pushes. Les deux
démarches attendent la console du porteur (`docs/magic-link-app-links.md`).


---

## ADR-025 — Jetons : l'échelle d'iOS à l'identique, des ressorts convertis, Nunito pour les deux « designs »
**Date:** 2026-10-22 · **Status:** accepted (lot F0b de la parité, #11570 / #11600)

**Context.** `DesignTokens.swift` est la source des jetons d'interface. Android n'en portait qu'une partie
(espacements sur une grille de 4 dp, cinq rayons, deux ressorts à raideur de Material, un délai d'échelonnement de
45 ms), si bien qu'un écran porté d'iOS retombait sur des littéraux. Côté typographie, iOS écrit le texte courant
dans la police système (SF Pro) et réserve le design arrondi (SF Pro Rounded) aux grands titres ; SF n'existe pas
sur Android.

**Decision.**
1. **L'échelle est celle d'iOS, sans filtre.** Espacements (dont `xxs` 2, `xsPlus` 6, `smPlus` 10, `mdPlus` 14),
   rayons (dont `xxs` 4, `xs` 8, `smPlus` 12, `lgPlus` 18, `xlPlus` 22), tailles de police 9..34, icônes, contrôles,
   bordures, opacités, ombres et largeurs de lecture (`formMaxWidth` 600, `contentMaxWidth` 700). La contrainte de
   grille de 4 dp est retirée : iOS intercale des demi-pas et les écrans portés les utilisent.
   `MeeshyScalesParityTest` lit `DesignTokens.swift` et exige un jumeau Kotlin de même valeur pour chaque jeton :
   ajouter un jeton côté iOS sans le porter fait rougir le test.
2. **Les ressorts se convertissent, ils ne s'approchent pas.** Un ressort SwiftUI `(response, dampingFraction)` est
   de masse unitaire : `dampingRatio = dampingFraction`, `stiffness = (2π / response)²`. `springFast` (0,25 / 0,7),
   `springDefault` (0,4 / 0,75) et `springBouncy` (0,5 / 0,6) sont posés ainsi ; `standardSpring()` et `bouncySpring()`
   restent comme alias de `springDefault()` et `springBouncy()`, pour ne pas toucher les appelants des autres lots.
   Le délai d'échelonnement passe de 45 à 40 ms (`staggerDelay` 0,04 s).
3. **Le texte suit la police du système ; l'emoji seul, non.** Les tailles sont en `sp` : `meeshyText(size, weight,
   rounded)` est l'équivalent de `MeeshyFont.relative` (Dynamic Type). `emojiTextStyle(size)` est celui de
   `MeeshyFont.emoji` : la taille `sp` est dérivée de la taille en dp et de la densité (`Dp.toSp()`), de sorte que
   l'emoji s'affiche à la taille EXACTE demandée (90 / 60 / 45) à tout réglage de police.
4. **Écart assumé : Nunito pour les deux designs.** Android n'a pas SF Pro ; la famille de marque est Nunito
   (arrondie), appliquée à tout le texte, y compris là où iOS reste sur la police système. `meeshyText(rounded = …)`
   garde le drapeau d'iOS et deux noms privés de famille (`DefaultDesignFontFamily`, `RoundedDesignFontFamily`),
   aujourd'hui identiques : si le produit veut un corps de texte neutre à côté des titres arrondis, UNE ligne change,
   aucun site d'appel. Poids ajoutés à la famille : 300 (Light) et 900 (Black), pour que tout poids iOS retombe sur
   un poids réel de la police variable.
5. **Cible tactile : 44 pt d'iOS, plancher de 48 dp d'Android.** `MeeshyControlSize.tapTarget` reste 44 (parité) ;
   `minTouchTarget` (48 dp, Material et TalkBack) est le plancher qu'un composant interactif ne franchit jamais.

**Rejected.** Garder la grille de 4 dp et arrondir les demi-pas d'iOS (un 14 devient 12 ou 16 : chaque écran porté
dérive d'un pixel sans que rien ne le dise). Une raideur de Material (`StiffnessMediumLow`) « proche » de celle d'iOS
(le rebond ne se ressemble pas). Un emoji en `sp` mis à l'échelle (à 2× de police, l'emoji de 90 remplit la bulle).
Charger une police de corps neutre pour imiter SF Pro (une seconde famille à embarquer, pour une différence que
l'utilisateur ne compare pas).

**Consequences.** Le premier lot qui consomme un jeton n'invente plus de littéral. Les ressorts de `EmojiPicker`,
`LanguageQuickStrip` et `StoryActionRail` s'assouplissent (raideur 200 → 158). `EmojiDetector.fontSizeSp` (90 / 60 /
45) et `MessageBubble` écrivent encore l'emoji en `sp` mis à l'échelle : le branchement de `emojiTextStyle` relève du
lot qui découpe la bulle (fichier chaud).

## ADR-026 — Épinglage SPKI de la passerelle (production et staging)

**Décision.** Le client OkHttp PARTAGÉ (REST, Socket.IO polling et WebSocket) porte un intercepteur réseau `CertificatePinInterceptor`, contribué par `CertificatePinnerContributor` (`@IntoSet HttpClientContributor`). Pour `gate.meeshy.me` et `gate.staging.meeshy.me`, un certificat de la chaîne doit porter une empreinte SHA-256 de SPKI (RSA 2048/4096, EC P-256/P-384) du pin-set (`GatewayPins` : clé courante + clé de secours), sinon `SSLPeerUnverifiedException` avant tout envoi de requête (donc de jeton). Miroir d'iOS (`CertificatePinning.swift`), dont le verdict (`CertificatePinDecision`) est repris dans `:core:model`. Le journal ne contient que l'hôte et le nombre d'empreintes, jamais la chaîne.

**Mode non configuré.** localhost, 10.0.2.2 et tout environnement personnalisé ne sont pas épinglés ; un pin-set vide laisse aussi l'hôte non configuré (validation système seule) — état de livraison tant que les empreintes de production ne sont pas renseignées (elles ne se mesurent pas depuis le conteneur de développement). `network_security_config.xml` refuse le clair en release ; la variante debug n'ouvre que localhost et 10.0.2.2.

**Expiration.** `GatewayPins.EXPIRES_AT_EPOCH_MILLIS` : passé ce jour, le pin-set est ignoré, la validation système reste, un avertissement est journalisé une fois par processus. Pas de brique silencieuse : l'application ne cesse pas de fonctionner parce qu'une rotation a été oubliée, mais l'oubli est visible.

**Procédure de rotation.** (1) Générer la future clé hors ligne, en RSA 2048 ou 4096, ou en EC P-256 ou P-384 : l'application refuse toute autre clé (RSA 3072, P-521, Ed25519), même avec la bonne empreinte. Calculer `openssl x509 -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64` et recopier la sortie telle quelle : 44 caractères, le « = » final compris, sans préfixe `sha256/` ni espace. (2) Publier une version qui l'ajoute à `BACKUP` (ancienne `CURRENT` conservée) et repousser la date d'expiration. (3) Attendre l'adoption de cette version (version minimale). (4) Faire émettre le certificat sur la nouvelle clé. (5) Version suivante : la nouvelle clé en `CURRENT`, nouvelle clé de secours en `BACKUP`. Jamais de bascule sèche (rétrocompatibilité de la production). Une clé hors du pin-set ne se sert ni avant l'échéance, ni le jour même : une application restée ouverte exige encore l'ancien pin-set jusqu'à son prochain démarrage. L'ancienne clé reste donc servie quelques jours APRÈS l'échéance.

**Amendement 2026-12-28 (#26648) — le WebSocket vérifie comme les appels REST.** OkHttp n'appelle aucun intercepteur réseau pour un WebSocket : celui du temps réel n'avait que la validation système. `CertificatePinnerContributor` pose donc aussi les empreintes sur le client lui-même (`okhttp3.CertificatePinner`), qu'OkHttp vérifie à la poignée de main TLS de toute connexion, avant la moindre requête. `CertificatePinInterceptor` se pose aux deux étages : à l'ouverture, où il refuse un hôte épinglé demandé en clair et écrit chaque refus sans la chaîne du serveur, même quand l'appel était parti vers un autre hôte ; sur la connexion, comme avant. Le temps réel ne suit aucune redirection, en WebSocket comme en long-polling : il s'ouvre à l'adresse demandée ou pas du tout. Une seule politique (`GatewayPins.POLICY`) alimente les trois. Miroir d'iOS (`SocketServerTrust.swift`).
- **L'échéance se lit à la construction du client**, donc au lancement : un pin-set qui expire en cours de route reste exigé jusqu'au prochain démarrage. Il est alors ignoré, et le journal le dit.
- **Une empreinte mal recopiée s'arrête en CI** : `SharedClientPinningTest` exige la forme exacte que l'application compare. Illisible, elle empêcherait la construction du client ; lisible sous une autre forme (sans son « = » final), elle ne correspondrait à aucun certificat et refuserait toute connexion.
- **Tant que `CURRENT` et `BACKUP` sont vides, rien ne change** : la validation système seule, sur le WebSocket comme sur REST.
- **Écarté** : vérifier depuis un `HostnameVerifier` (il reçoit la chaîne brute du serveur, pas la chaîne validée) ; vérifier à la réponse du serveur (la demande serait déjà partie).

---

## ADR-027 — La fin de session vide aussi le cache VIDÉO Media3, réels publics compris
**Date:** 2026-10-28 · **Status:** accepted · **Issue:** #13571

**Context.** `AccountMediaWipe` ne vidait que l'audio ; les tronçons vidéo des pièces jointes privées
(`/api/v1/attachments/file/…`) lus avec le jeton de A restaient sur disque pour B.

**Decision.** Audio et vidéo sont vidés ensemble. Le cache vidéo ne distingue pas un réel public d'une pièce
jointe privée (clé = URL) : on ne garde rien plutôt que de deviner.

**Rejected.** Ne garder que les vidéos publiques : exigerait de classer chaque URL, et une erreur de classement
fait fuiter une vidéo privée entre comptes. Le coût (re-téléchargement de réels publics) est borné et sans risque.

**Consequences.** Premier réel du compte suivant à froid ; plus aucune vidéo du compte quitté sur disque.

**Amendement 2026-11-03 (#15486, chantier #15462).** La fin de session vide aussi : (1) le cache des FORMES D'ONDE, mémoire
et disque (`com.meeshy.waveforms.v2`, `WaveformModule.waveformsOnLogout` → `WaveformCache.clearAll`), car un relevé dérive
du contenu du compte quitté ; (2) la mémoire des POSITIONS de lecture (`PlaybackModule.positionsOnLogout`, déjà un
`PerAccountCache`, désormais prouvée par témoin). Le moteur partagé (`ConversationAudioCoordinator`) lit par le cache AUDIO
de `MeeshyMediaCache` (clôture d'époque, bail contre l'éviction) via la couture `AudioPlaybackSources` liée par `:app` ; son
cache séparé `cacheDir/audio-playback` (64 Mo, sans clôture de compte) disparaît et le dossier est purgé une fois au
démarrage (`LegacyAudioPlaybackCache`). Un vocal protégé (éphémère, vue unique, flouté, chiffré) se lit en direct : ni cache,
ni bail, aucun octet sur le disque.

**Condition de la garde (audit 2026-11-04, #15486).** « Protégé » n'est vrai que si la FILE le dit : la protection naît
dans `AudioQueueBuilder`, depuis les champs REQUIS `AudioQueueMessage.isProtected` et `AudioQueueAttachment.isProtected`
(un vocal est protégé si son message OU sa pièce l'est, leçon 275), que le producteur calcule par la loi unique
`VoiceQueueProtection` (`ofMessage` : vue unique, flou, éphémère — échéance, durée ou bit, flamme comprise —, chiffré ;
`ofPiece` : la pièce masquée ou scellée, ou son message). Aucun maillon n'a plus de défaut `false` : `QueuedAudio`,
`AudioPlaybackEngine.play` et `AudioSource.Remote` exigent la valeur, un oubli ne compile pas. Le producteur du fil
(#14899) DOIT bâtir sa file par ces deux lois ; tant qu'il n'existe pas, aucun appelant ne joue par le coordinateur.

---

## ADR-028 — L'app native reprend la fiche Play `me.meeshy.app` ; la coque devient `me.meeshy.webapp`
**Date:** 2026-10-29 · **Status:** accepted (décision porteur, #13619 — remplace ADR-024)

**Context.** La coque Capacitor était publiée en production sous `me.meeshy.app`. Le porteur fait de
l'application native l'application Android de Meeshy et met la coque hors service pour le moment.
Un identifiant Play ne se renomme pas : seule la fiche existante garde les utilisateurs et les avis.

**Decision.** `applicationId = me.meeshy.app` (`.debug` en debug), version 3.x au-dessus des 2.x de la coque,
`versionCode` lu de `-PmeeshyBuildNumber` au-dessus de tout code déjà envoyé, signature avec la clé d'envoi
de la fiche (lue hors dépôt, comme la coque). La coque passe sous `me.meeshy.webapp` et déclare ce
`bundleId` ; la passerelle lit `me.meeshy.app` comme NATIVE, y compris le jeton qu'une coque 2.x avait
enregistré (la mise à jour garde le jeton FCM et son `bundleId`).

**Rejected.** Une nouvelle fiche `me.meeshy.android` : elle repartait de zéro utilisateur et laissait la coque
en production. Distinguer coque et native sous `me.meeshy.app` par la version : inutile, la coque n'y est plus servie.

**Consequences.** Les utilisateurs de la coque reçoivent la native en mise à jour et se reconnectent une fois
(la session WebView ne se transfère pas). L'app Firebase `me.meeshy.app` et l'entrée `assetlinks.json`
`me.meeshy.app` servent la native telles quelles. Republier la coque exige une fiche `me.meeshy.webapp`, une
app Firebase et une entrée `assetlinks.json` à son nom.


---

## ADR-029 — La session d'un compte survit à la réinstallation, dans le Block Store, liée à l'appareil
**Date:** 2026-11-01 · **Status:** accepted · **Issue:** #14058

**Context.** iOS garde ses jetons dans le Keychain (`ThisDeviceOnly`), qui survit à la désinstallation ;
Android (`allowBackup="false"`) redemandait identifiant et mot de passe après chaque réinstallation.

**Decision.** `BackedUpTokenStore` décore le `TokenStore` : toute session COMPLÈTE de compte (identité, JWT,
jeton de session — le pair que `POST /auth/refresh` exige ; jamais le mot de passe) est recopiée dans le Block
Store (`setShouldBackupToCloud(false)`, une clé par serveur), et `clear()` l'efface sous le même verrou. La
charge porte l'`ANDROID_ID` : un transfert d'appareil à appareil (que le Block Store fait même sans nuage) ne
s'ouvre pas, il s'efface. Au démarrage sans session, `AuthRepository.restoreBackedUpSession()` renouvelle la
sauvegarde ; un refus l'efface sans message — un 401, ou un 403 `AGE_BELOW_MINIMUM`, seuls verdicts de la
passerelle (#14078, `SessionRefresher.refuses`) — ; hors ligne, en panne serveur ou derrière un proxy, elle est gardée.
Un renouvellement en cours de session suit la même règle : ce qui n'est pas un refus rend `Renewal.Deferred`, la
session et sa sauvegarde restent (#14078). Un refus sans session locale
n'annonce plus d'expiration (`SessionRefresher.signalsExpiry`). Une connexion à la main annule la restauration. « Rester connecté » décoché (décision porteur) : aucune
sauvegarde, et l'entrée existante est effacée (`KeepSignedInConsent`, relu dans `SavedAccount.keepsSession`).

**Rejected.** `allowBackup` + Auto Backup : la sauvegarde part dans le nuage et vers un autre appareil.
Sauvegarder le mot de passe ou un `CredentialManager` : ce serait garder un secret que l'utilisateur n'a pas
confié à l'app. Restaurer sans renouveler : l'app s'ouvrirait sur un jeton peut-être révoqué.

**Consequences.** La survie suppose Play Services et la Sauvegarde Google active sur l'appareil ; sinon, le
comportement d'avant. La copie dort chez Play Services, hors du Keystore de l'app. Les comptes gardés « rester
connecté » ont chacun leur entrée (#14079, `AccountShelf`, clé `<serveur>.account.<id>`, même liaison à l'appareil),
les quinze plus récents — le Block Store porte seize entrées, l'une est la session active. `KeptAccountsBackup`
accorde le coffre à la liste des comptes ; à l'installation neuve, les comptes que l'appareil ne connaît plus
reviennent au sélecteur avec leur session dormante. Une déconnexion ou un refus n'efface que l'entrée du compte visé.


---

## ADR-030 — L'E2EE Android repose sur libsignal (0.105.4, puis 0.106.2 avec #17113), par appareil, comme iOS
**Date:** 2026-11-02 · **Status:** accepted (dev/staging) · **Issue:** #14591 (sous #14370) · **Gates:** #11548 (avis AGPL), #3710 (audit externe)

**Context.** Directive porteur du 2026-11-02 : tous les clients chiffrent de bout en bout. La passerelle sert déjà
l'annuaire par appareil (`/api/v1/e2ee/*`, PQXDH : pré-clé signée, Kyber de dernier recours, pré-clés uniques EC et
Kyber), le relais d'enveloppes avec l'admission Sesame (409 `E2EE_DEVICES_MISMATCH`), `e2ee:envelope` et le rattrapage
`GET /e2ee/envelopes` ; iOS s'en sert (`packages/MeeshySDK/Sources/MeeshyE2EE`, spec
`docs/superpowers/specs/2026-10-23-e2ee-libsignal-ios-macos.md`). L'Android n'avait que le flux hérité `/signal/keys`
(Tink X25519/Ed25519, publication coupée) : aucun message ne se chiffrait ni ne se lisait.

**Decision.**
- **Bibliothèque** : `org.signal:libsignal-android` **0.105.4** à la décision, **0.106.2** depuis #17113 (les quatre
  plateformes montent ensemble, `packages/shared/decisions/2026-11-09-une-montee-de-libsignal-est-un-seul-lot-sur-les-quatre-plateformes-17113.md`), la version d'iOS (`packages/LibSignalClient/LIBSIGNAL_VERSION`)
  et de la passerelle. Signal ne publie plus sur Maven Central depuis la 0.86 : le dépôt
  `build-artifacts.signal.org/libraries/maven/` est déclaré dans `settings.gradle.kts`, restreint au groupe `org.signal`.
  Aucune primitive maison : PQXDH, Double Ratchet et XEdDSA sont ceux de la bibliothèque.
- **Licence** : libsignal est sous **AGPL-3.0**. Le développement et la recette sur staging ne sont pas bloqués ; la
  **promotion en production** d'un build qui la lie attend l'avis juridique signé (#11548) ET la revue cryptographique
  externe (#3710).
- **Chaîne de compilation** : libsignal 0.105 est compilée en Kotlin 2.2 (`kotlin-stdlib` 2.2.20). Un compilateur 2.0 ne
  lit pas ses métadonnées (vérifié : « binary version of its metadata is 2.2.0, expected version is 2.0.0 ») ; un 2.1 les
  lit. Kotlin passe donc de 2.0.21 à **2.1.20**, KSP à 2.1.20-1.0.32 (KSP1, comme avant), Hilt à 2.56.2. La version
  Maven Central la plus récente (0.86.5, Java pur) a été écartée : un an d'écart avec iOS sur un protocole qui a reçu
  le ratchet post-quantique entre-temps, et l'interopérabilité avec iOS est l'objet même du lot.
- **Module** : `:core:e2ee`, Kotlin sans import `android.*`, miroir de `MeeshyE2EE` : contenu `E2EEContent` v1 à l'octet
  près (JSON canonique, clés triées), remplissage, modèles de l'annuaire et du relais, stores libsignal sur un coffre
  transactionnel, enrôlement, scellement Sesame, ouverture. Il se teste sur une JVM nue (`./meeshy.sh jvm-check`) avec
  `libsignal-client` et son natif Linux : les allers-retours PQXDH sont de vrais chiffrements. Le stockage (coffre scellé
  AES-256-GCM sous une clé enveloppée par le Keystore) et le transport vivent dans `:sdk-core`.
- **Une identité par installation**, comme iOS (spec § 3.1) : pas de transfert de clé privée entre appareils. Les clés
  privées ne quittent jamais l'appareil et ne sont jamais écrites en clair sur le disque. Android n'a pas d'extension de
  notification hors processus : un verrou du processus suffit à sérialiser le ratchet (iOS : `flock` app ↔ NSE).

**Rejected.** Corriger le flux hérité `/signal/*` (non ratchetant, une identité par compte) ; libsignal 0.86.5 depuis
Maven Central ; recompiler libsignal soi-même ; contourner la vérification de métadonnées
(`-Xskip-metadata-version-check`) — le compilateur 2.0 plante sur ces classes, et un contournement dans un module
cryptographique n'est pas acceptable.

**Consequences.** Le passage à Kotlin 2.1 touche tous les modules ; seule la CI `android.yml` le prouve. L'APK grossit des
natifs libsignal (non mesuré ici : la mesure APK/AAB avant/après est un critère de la recette). Le flux hérité
(`core/crypto/keys`, `E2eeBundlePublisher`, publication coupée) reste en place, inerte, et se retire dans un lot séparé.
libsignal-android déclare `coreLibraryDesugaringEnabled=true` : l'app active le désucrage (`desugar_jdk_libs`). Seule
`libsignal_jni.so` part dans l'APK (la bibliothèque de test et les natifs de bureau sont exclus) ; ses symboles ne sont
retirés que si la CI dispose du NDK.

**Stockage du clair (miroir de `EndToEndDiskPlaintextLaw`, iOS #12999).** La base Room n'est pas chiffrée : le clair d'un
message e2ee n'y entre jamais, ni dans la file d'envoi. Il vit dans le coffre E2EE (base SQLite dédiée de
`noBackupFilesDir/e2ee`, chaque ligne AES-256-GCM sous une clé enveloppée par le Keystore), sous l'identifiant servi et
sous le `cid_` pour mes envois ; Room ne garde que `[Encrypted]` et le fil relit le clair en mémoire. Le coffre survit à
la déconnexion (même compte, même historique, comme iOS) ; un autre compte le réinitialise à son enrôlement.

**Hors de ce lot (suivis du #14591).** Appairage de mes appareils par QR (sans lui, mes autres appareils sont
`unapprovedOwnDevices` et ne reçoivent rien), signaux chiffrés (gardés au coffre, pas encore appliqués), pièces jointes
`client-v1`, groupes (Sender Keys), aperçu déchiffré dans la liste et la notification, numéros de sécurité.


## ADR-031 — Le drapeau de la bulle ouvre un panneau secondaire, comme iOS (#15471, remplace la divergence du `LanguageFlagTapResolver`)

Le toucher d'un drapeau changeait jusqu'ici la langue PRIMAIRE de la bulle (« un seul texte cohérent », écart assumé
avec iOS). La directive #11570 vise l'iso : `BubbleFlagTap` (`:core:model`, miroir de `BubbleLanguageFlagController`)
décide — langue d'origine ou primaire du Prisme : le texte principal y revient et le panneau se ferme ; autre langue
avec contenu : le panneau SECONDAIRE sous le texte s'ouvre (second toucher : il se ferme) ; langue sans contenu : la
traduction est demandée (indicateur d'attente sur le drapeau). L'état ouvert/fermé est un état de VUE de la bulle
(`ChatMessageRow`, comme `@State secondaryLangCode`), jamais du fil. Le bouton traduire est en première position stable
du pied et disparaît dès qu'un drapeau existe ; les drapeaux ne sont plus rendus en `FlowRow` sous le texte.
`LanguageFlagTapResolver.resolve` (fil, commentaires, stories) garde son modèle à texte unique : la divergence n'y reste
qu'en dehors de la bulle de chat. Le Prisme (rangs 1 à 4, original si rien ne correspond) n'a pas changé : une seule
fonction, `PrismTranslationResolver`.

## ADR-032 — La fiche d'un participant se garde en mémoire, par lecteur (#15680, renverse la mention « pas de cache » de `ConversationRepository.participantProfile`)

Jusqu'ici la fiche ne se cachait pas : elle porte des faits que la passerelle gate PAR LECTEUR (`email`, `entryLink`,
`historyVisibleFrom`, `canGrantHistory`), et une copie aurait servi à un lecteur ce qui a été masqué à un autre. iOS
peint pourtant sa fiche au geste, et un spinner à chaque ouverture viole le cache-first. Le renversement se fait avec
quatre garde-fous, tenus par `ParticipantProfileCache` (`:sdk-core`, mémoire seule, jamais Room) : (1) la clé est
lecteur + conversation + participant, un autre lecteur ne lit jamais la copie ; (2) la copie porte le rôle du lecteur
et est jetée dès qu'il change ; (3) un 404 l'efface (« Cette personne a quitté la conversation ») ; (4) elle est un
`PerAccountCache`, vidée à la déconnexion. Le chargement n'apparaît que sur cache vide, un échec de synchro ne retire
pas la fiche. Le droit d'écrire reste le signal du serveur (la présence de `entryLink`), jamais recalculé, et chaque
écriture ne porte qu'UN droit. `participant:rights-updated` (clé `historyVisibleFrom` présente = pose ou efface, absente
= rien) et `user:updated` mettent la fiche ouverte et sa copie à jour sans relecture.

Amendement (audit #15733) : un ViewModel PAR fiche (`hiltViewModel(key = conversation/participant)`), et chaque
coroutine capture sa fiche — une réponse, un 404 ou une écriture qui revient pour une autre fiche que la courante n'est
ni peint ni mis en cache (l'écriture tardive efface la copie de SA fiche). Sans rôle du lecteur, la copie n'est ni lue
ni écrite : les deux points d'entrée (`ConversationMembersSheet`, `rememberProfileTap`) le passent. 401 et 403
effacent la copie comme le 404 ; seul un échec de transport ou un 5xx garde la fiche peinte.
Le rôle passé est le rôle CONNU (`ApiConversation.knownUserRole` : celui de la passerelle, sinon du roster), jamais le
repli `MEMBER` de `currentUserRole` : un lecteur dont le rôle est inconnu n'a pas de copie. Le rôle est une clé de
l'effet de chargement (un lecteur rétrogradé fiche ouverte relit), et la fiche fermée coupe ses écouteurs de la room
(`ParticipantProfileViewModel.close`).

---

## ADR-033 — Quatre arêtes feature → feature sont admises, nommées, et tenues par une garde (#17018, amende ADR-003)

ADR-003 interdisait toute arête entre features, et le graphe en portait déjà quatre. Plutôt que de laisser l'écart
croître en silence, la règle se dit comme le graphe : une arête feature → feature n'est admise que si une feature
CONSOMME une section d'écran qu'une autre feature possède déjà (vue Compose + ViewModel Hilt + chaînes d'un seul
tenant), parce que la déménager dans `:sdk-ui` y tirerait un ViewModel et des dépôts qui n'appartiennent pas au
design system. Le graphe doit rester acyclique. Les arêtes admises :

- `:feature:profile` → `:feature:contacts` (la fiche monte `ReceptionBlockSection`, #16643)
- `:feature:reels` → `:feature:stories`
- `:feature:reels` → `:feature:feed`
- `:feature:stories` → `:feature:feed`

`scripts/check-feature-edges.sh` (témoins : `check-feature-edges.test.sh`, job « Graphe des modules » d'`android.yml`)
rejette une arête hors de `scripts/feature-edges-allowlist.txt`, une arête admise absente du graphe ou de cette ADR, et
tout cycle. Admettre une cinquième arête = l'écrire ici ET dans la liste, dans le même commit.
La garde lit une arête hors commentaires, sous ses trois écritures (`project(":feature:x")`,
`project(path = ":feature:x")`, `projects.feature.x`). Elle est un script et non un plugin `build-logic/` (que
l'ADR-003 annonçait et que le dépôt n'a jamais porté) : elle tourne en secondes, sans SDK Android, donc aussi dans
les conteneurs où Gradle ne démarre pas.

## ADR-034 — Un compte retient son environnement ; le reprendre relance l'app sur son serveur (#21245, jumelle iOS #21244)

Un compte enregistré porte `serverOrigin` (le serveur qui a émis sa session). Toucher un compte GARDÉ — au sélecteur de
la connexion ou dans « Changer de compte » des réglages — applique d'abord son environnement, rend actifs ses jetons
endormis (`TokenStore.activate`), puis relance le processus (`relaunchOnPersistedServer`) : sur Android le client
réseau, le socket et les adresses des médias sont dérivés une fois par processus (`NetworkModule.providesMeeshyConfig`),
donc seul un nouveau processus joint le serveur du compte. iOS change d'environnement à chaud ; Android relance, même
sans changement de serveur, pour qu'aucun singleton ne porte l'état du compte quitté. Aucune saisie dans les deux cas.

Quitter un compte gardé l'endort (`TokenStore.detach`) : ses jetons restent dans son espace du coffre, les caches sont
purgés comme à la déconnexion. « Se déconnecter » ferme la session (reprise = mot de passe). Au plus
`KeptSessionLimit.PRODUCTION` (7) sessions de production gardées : la 8e connexion ferme la moins récemment utilisée
(jetons, entrée du coffre des comptes gardés, `POST /auth/logout`) ; le staging et les serveurs personnalisés ne
comptent pas ; le compte reste enregistré. Un jeton ne part jamais vers un autre environnement : la fermeture d'une
session d'un autre serveur n'appelle pas la passerelle, et une fermeture en attente (WorkManager) porte son origine et
ne se rejoue que face à elle (`SessionOriginGuard`). Une entrée écrite avant reçoit l'environnement de l'appareil au
premier chargement, et la liste est réécrite une fois.

Toute session qui s'ouvre enregistre son compte et compte dans les sept, quel que soit son chemin : la connexion par
mot de passe (et son second facteur) par `AuthViewModel.sessionOpened`, et tout ce qui s'ouvre hors du formulaire —
inscription, lien magique, preuve par e-mail, nouvelle connexion après une session fermée — par
`AuthViewModel.onExternalSessionOpened` → `AccountSessions.recordActiveOpened`, le point où ces chemins convergent.
Une reprise dont le réveil échoue ne laisse pas l'appareil à moitié quitté (`AccountResume`) : le compte quitté est
réveillé et l'app se relance sur lui, ou, s'il n'avait rien à réveiller, la connexion se présente, temps réel coupé.

## ADR-035 — La bannière d'un autre compte enregistré s'affiche et son toucher passe sur ce compte (#21303, jumelle iOS #21300)

Un push qui nomme (`recipientUserId`) un AUTRE compte enregistré sur l'appareil n'est plus écarté (`PushRecipient.OTHER_ACCOUNT`) :
il devient une bannière à son nom (« Pour Ada » en sous-texte), sous son propre index et son propre groupe, sans
aucune action (Répondre, Marquer comme lu, « Je vais bien » agiraient sous la session active), et sans rien d'autre —
ni sonnerie d'appel, ni révocation, ni observateur (pré-enregistrement, badge…) : tout cela écrirait dans la session
active. La conversation ouverte et le socket du compte actif ne la taisent pas. Un compte inconnu de l'appareil reste
écarté (`OtherAccountBanner`, `PushMessageDispatcher`).

Son toucher (`PushAccountRoute`, `OtherAccountPushTap`) : compte actif ⇒ inchangé ; compte qui garde sa session ⇒
`AccountSessions.resume`, le chemin de « Changer de compte », puis la relance d'ADR-034 ; la destination n'est écrite
sur disque (`PendingAccountTap`, `commit` synchrone) qu'APRÈS la reprise réussie et ne se rejoue au démarrage que sous
le compte qu'elle nomme, dans les cinq minutes ; bascule ratée ⇒ rien ne s'ouvre. Compte enregistré sans session ⇒
connexion pré-remplie sur lui, qui survit elle aussi à la relance. La session active ne marque jamais lue la
notification d'un autre compte : elle l'est sous le compte repris, au rejeu.

## ADR-036 — Les amis s'ouvrent par les en-têtes ; les suggestions du jour ont UNE source (#21315, #21316, #21317)

Les suggestions d'amis viennent de `GET /directory/suggestions` (contrat `packages/shared/types/friend-suggestions.ts`,
miroir `core/model/.../friend/FriendSuggestion.kt`) : `SuggestionsRepository` n'appelle plus la recherche à requête
vide, que la passerelle refuse (#12488). Une raison voyage à plat (`FriendSuggestionReasonWire`) et se lit en type somme
par `toReason()` : une `kind` inconnue ou un champ requis manquant donne `null` et s'ignore, donc une raison ajoutée
côté serveur ne casse jamais le décodage. La raison affichée est la plus forte (`FriendSuggestionReasons.primary`), et
sa phrase a UN site, `friendSuggestionReasonText` (`:sdk-ui`), que partagent la bande et la vue Amis. Le cache Room
(`discover_suggestions`) garde l'ordre servi ; écarter retire la ligne tout de suite et la remet si la passerelle refuse.

Le barreau « Découvrir » a quitté l'échelle du menu flottant. La vue Amis s'ouvre par le bouton Amis des en-têtes Chats
et Feed, qui porte la pastille des demandes reçues (`FriendRequestsBadge`) ; l'en-tête Chats ouvre aussi la carte des
amis (`LocationMapDialog`, sans route), et le bouton « À proximité » du Feed est devenu le bouton carte, même
destination. Les routes `contacts/discover` et `contacts/requests` restent servies et ouvrent l'onglet Amis.

L'onglet Amis (`ContactsTab.Friends`) remplace Demandes et Découvrir par UNE liste, composée par `FriendsSections` à
partir des deux modèles existants (`RequestsViewModel`, `DiscoverViewModel`) : aucun état n'est dupliqué. La bande de
suggestions de la liste de conversations ne lit rien tant que la liste n'est pas celle d'un nouvel arrivant
(`NewcomerSuggestionBand`, dix conversations au plus, ni recherche ni filtre) ; l'hôte `:app` la branche par
`ConversationListFriendsEntry`, parce que deux modules `feature` ne se connaissent pas (ADR-033).

**Le visage d'une suggestion (#21346, #21341).** Le contrat sert de quoi dessiner la personne : `languages`,
`countryCode` (seulement s'il diffère du pays du lecteur), `bannerUrl`, `accentColor`, `profileDecor`, et la raison
`close-circle-chain` (rang 4, avant la communauté partagée). Le miroir les lit absents comme vides, le décor par le
sérialiseur tolérant des fiches (`ServedProfileDecor`). `FriendSuggestionFace` (`:core:model`) en est la projection
PURE — deux langues au plus puis « +n », drapeau, bannière, accent servi — et se prouve en local ; `:sdk-ui` la peint
par quatre briques partagées (`friendSuggestionAccent`, `FriendSuggestionBanner`, `FriendSuggestionLanguageBadges`,
`FriendSuggestionCountryFlag`), que la carte de la bande et la ligne de la vue Amis posent sur `MeeshyGlassSurface`
teintée de l'accent (flou dès l'API 31, repli translucide en dessous). L'avatar porte le contour équipé et aucune
présence. Les lignes de demandes prennent le même verre, teinté de la couleur de la personne, et le contour que leur
charge sert déjà. « Écrire » sur une suggestion passe par le `DirectConversationOpener` partagé
(`SuggestionWriteViewModel`) ; l'hôte `:app` fournit l'ouverture de la conversation à `ContactsScreen`. Le design de
bannière et le cadre de bannière équipés (`profileDecor.banner`, `bannerFrame`) ne sont pas peints sur ces surfaces :
leur catalogue vit derrière `:feature:profile`.

## ADR-037 — Les deux gestes du lecteur de stories : appui long = pause, glisser haut = boucle, scène toujours ajustée (#21966, jumelle iOS)

Directive porteur du 2026-12-05 (`docs/product/meeshy-reader-modele.md` § « Les deux gestes du lecteur de stories »),
référence iOS. Elle supplante la couverture du viewport en plein écran (#6806) et la bascule inversée du chrome
(un appui long en plein écran le révélait).

- **Appui long** : 450 ms (`STORY_HOLD_MILLIS`), tolérance 24 dp (`StoryGestureDecisions.SLOP_DP`). Il fige et masque le
  chrome ; le relâchement ne relance pas, un second appui long ou un toucher de bord relance.
- **Glisser vers le haut** : la session plein écran est une cause de BOUCLE (`StoryPlaybackCauses.fullscreen`,
  `StoryPlaybackHold.resolve` : pause > boucle > avance). Un toucher de bord passe à la story voisine et la session
  reste ; on en sort par glisser bas ou par le menu.
- **Chrome visible ⇔ ni plein écran, ni pause d'APPUI LONG** (`StoryFullscreenChrome.chromeVisible`). La cause de la
  pause vit dans `StoryReaderPause` (`:core:model`, prouvée en local) : le double toucher, une interruption du système
  et un moment de jeu figent sans toucher au chrome. Le lecteur lit la cause sur `StoryViewerViewModel.isHoldPaused`
  (un `StateFlow`, pas un champ de `StoryViewerUiState` : sa règle d'extension tient). Le composeur épinglé est du
  chrome : il suit `chromeVisible`, sauf saisie en cours.
- **La scène 9:16 est ajustée, jamais couverte** : `StoryCanvasFraming` rend l'identité pour `IMMERSIVE` comme pour
  `FREE` (coins droits) ; seule `CARDED` réduit et arrondit.
- **Les cotes de la carte sont des dp** : `StoryReaderCanvasLayout.framing` reçoit la densité de l'hôte. Avant ce lot
  les 72 / 64 / 8 / 22 s'ajoutaient à un viewport en pixels : sur un écran dense la carte mordait sous l'en-tête.

## ADR-038 — Une page de la fenêtre récente n'efface rien sous sa coupe, ni une page vide : ne plus servir n'est pas supprimer (#22313)

Constat de l'audit a posteriori de 279001f405 (2026-12-06). La fenêtre récente élague les messages détenus qu'elle ne
sert pas et inscrit au coffre l'effacement du clair de chaque message scellé (#14655) ; pour une conversation chiffrée,
le coffre en est la seule copie. Deux règles élaguaient SOUS la coupe de la page : une page vide déclarait parties toutes
les lignes détenues avant elle (#18915), et une page courte servie « en entier » (`hasMore` faux, son `total` servi sous
sa `limit`, une lecture `before` vide) emportait les lignes plus anciennes (279001f405, #19423). Or la passerelle cesse de
SERVIR des messages vivants quand le plancher d'historique du lecteur avance (`historyVisibleFrom` posé par un
administrateur de la conversation, une rétrogradation, un rôle de plateforme perdu, `canViewHistory` retiré), et ce
plancher borne aussi le compte de la page et la lecture `before`. Le même geste effaçait donc pour de bon le clair de
messages vivants, les miens compris, quand moins de 20 restaient visibles, et rien au-delà.

- **Une page n'efface que ce qui se classe AU-DESSUS de sa coupe** (`RecentWindowPrune.gone`, `MessageCacheSource.prune`).
  Une page vide n'a pas de coupe : elle n'efface rien.
- **Aucune « preuve » côté client** : ni la pagination ni une lecture avant la fenêtre ne distinguent « supprimé » de
  « plus servi », toutes deux étant bornées par le plancher. La suppression sous la coupe attend une preuve POSITIVE
  servie par la passerelle (#19423, qui dépend de #22315 et #22316).
- Les preuves positives déjà servies effacent toujours le clair : pierre tombale, expiration servie, vue unique ouverte
  (`recordServedGone`), événement nommé (`recordNamed`), conversation supprimée (`recordConversation`).

Ce que la décision rouvre, assumé :

| cas | avant #22313 | depuis #22313 |
|---|---|---|
| message vivant sous le plancher du lecteur, page courte ou vide | ligne et clair effacés, sans retour | ligne et clair gardés |
| message supprimé ailleurs, événement manqué, au-dessus de la coupe | élagué, clair effacé | inchangé |
| message supprimé ailleurs, événement manqué, sous la coupe d'une page courte | élagué (279001f405) | gardé avec son clair jusqu'à #19423, comme avant 279001f405 |
| message supprimé ailleurs, événement manqué, page vide | élagué (#18915) | gardé avec son clair jusqu'à #19423, comme avant #18915 |
| historique vidé ailleurs (`clearHistoryBefore`), lignes d'avant la date | élaguées par absence (page vide, A8) | gardées avec leur clair : Android n'applique pas le champ (#22377) ; latent, aucun client n'appelle `clear-history` |

Un clair qui s'attarde se rattrape par la preuve positive ; un clair vivant perdu ne se rattrape pas.

- **« Événement manqué » a une mesure.** Aujourd'hui, la seule preuve positive d'une suppression pour tous est son
  ÉVÉNEMENT (`message:deleted`), reçu en direct ou rejoué par la file de livraison, qui le garde 48 h au plus et dans la
  limite de 500 entrées par utilisateur (`packages/shared/types/delivery-queue.ts`). La liste des messages n'en sert jamais
  la pierre tombale (`messages-list.ts`, `deletedAt: null`). Une absence plus longue, ou une file débordée, laisse la ligne
  et son clair jusqu'à #19423, dont la piste est `GET /sync?collections=messages` (Android ne demande que `CONVERSATIONS`).
- **Les gardes.** La page vide : `RecentWindowPruneTest` (« an empty page declares nothing gone… ») et
  `ServedPlaintextErasureTest` (« an empty window keeps the sealed rows… »). Le retour de A8 : `ServedPlaintextErasureTest`
  (« a window serving the whole history keeps… ») SEUL. La règle pure ne prend plus aucune affirmation sur l'historique,
  donc elle ne peut plus l'écrire. Les témoins voisins servent chacun un autre signal tentant (lecture `before` qui trouve
  ou échoue, `hasMore` vrai, nul ou absent, page pleine) et gardent contre un A8 plus étroit.

## ADR-039 — Une suppression refusée ne se décide que sur une preuve du serveur : « absent », le silence et un 404 sans code ne décident rien, et la file retient le règlement en attente (#18909, reprise de #19352, #22341, #22423)

Audit du 2026-12-06 sur le report Android de #19352 (rejeu A1, A6), puis audit 3 du même lot (constats 1, 2, 5 et 6).
L'effacement du clair E2EE est irréversible (`PlaintextErasureLedger`, concierge, `wasErased`), et rendre vivant un message
supprimé pour tous fait reparaître son clair chez son auteur (`EndToEndPlaintextOverlay` ne lit que `deletedAt`) : ce qui se
décide après un refus se décide sur une preuve, jamais sur un silence.

- **La règle vit dans `:core:model`** (`RefusedDeletionSettlement`, prouvée par `jvm-check`) ; `settleRefusedDeletion` l'applique
  et `SendFailureClassifier.deletionRefusal` relit le refus dans la raison que la ligne épuisée garde.

| relecture du message par son id | refus servi | décision |
|---|---|---|
| servi vivant | quel qu'il soit | rendu, la copie servie reprend sa place |
| page sans lui, ou pas de réponse à temps | `404`/`410` codé `MESSAGE_NOT_FOUND` | suppression confirmée, clair effacé |
| page sans lui | `409 E2EE_SIGNAL_CHANNEL_REQUIRED` ou `400 MODERATION_REASON_REQUIRED`, reçu à l'instant (drainer) | rendu sans copie (la passerelle venait de trouver le message vivant) |
| pas de réponse à temps | ces deux mêmes refus | rien (#22423) |
| page sans lui, ou pas de réponse | tout autre : 404 sans code, page d'un proxy, budget d'essais épuisé, 403 du middleware, 410 codé pour autre chose, preuve de vie relue au rejeu | rien : pierre tombale et clair gardés, ligne laissée sans marque pour le rejeu |

- **« Un message servi supprimé » n'est PAS une preuve disponible**, contrairement à ce que posait la première rédaction de
  cette ADR : la liste ne sert jamais la pierre tombale (`messages-list.ts`, `deletedAt: null`, mesuré par l'ADR-038 « Événement
  manqué a une mesure »). Le cas reste câblé (`SERVED_DELETED` : la relecture a déjà appliqué ce qu'elle a servi) pour une
  passerelle qui le servirait un jour ; aucune décision ne l'attend.
- **Le client est juste contre les DEUX passerelles** (#9223). Celle de la production (et celle de `dev` avant #22475) répond au
  `DELETE` d'un message qu'elle a déjà supprimé par un `404` SANS code (`sendNotFound(reply, 'Message non trouvé')`) : lu
  `HTTP_404`, indiscernable d'un proxy, retenté puis épuisé sur « Transient delivery failure ». Une réponse perdue après la
  validation, une suppression faite depuis un autre appareil, un modérateur qui a supprimé le premier : la première rédaction
  RENDAIT ce message vivant, en clair s'il était scellé (audit 3, constat 1) ; il reste supprimé, son clair au coffre jusqu'à une
  preuve (l'événement `message:deleted` rejoué, ou #19423). Celle de `dev` depuis #22475 (fusionnée en b1947e3985, pas encore
  promue en production) code ce 404 `MESSAGE_NOT_FOUND` : la seule preuve de suppression qu'un refus apporte. Témoins :
  `ExhaustedMessageGestureTest` (« a deletion the current gateway already applied, whose answer was lost, stays deleted », son
  maillon, et le témoin de `dev` « refused for good » restauré avec sa raison d'origine), `DeleteMessageGoneRefusalTest`.
- **Les refus qui prouvent l'existence sont une liste BLANCHE de codes servis APRÈS la recherche du message**
  (`findFirst({ id, deletedAt: null })`) : `409 E2EE_SIGNAL_CHANNEL_REQUIRED` (#13790) et `400 MODERATION_REASON_REQUIRED`. Le 403
  que la route sert après la recherche n'a pas de code (`sendForbidden(reply, …)`) : il se lit `HTTP_403`, comme un proxy (#22507
  le fait coder). Les 403 CODÉS qui atteignent la route (`REGISTERED_USER_REQUIRED`) viennent du middleware d'authentification,
  avant toute lecture du message : ils ne prouvent rien de lui. Un code inconnu ne décide rien ; un code que la passerelle ajoute se
  rajoute ici, avec son témoin (`RefusedDeletionSettlementTest`).
- **Une relecture qui n'a pas répondu ne rend rien** (#22423), même après un refus qui a prouvé le message vivant : la suppression
  optimiste a vidé son contenu, et un rendu sans copie laissait une bulle vivante et VIDE. La ligne reste sans marque, et le
  rejeu de la session suivante la relit et rend le message ENTIER. Au rejeu, la preuve de vie date de la session d'avant : elle
  ne rend plus rien sans copie servie.
- **Une lecture « absente » n'est pas une preuve** (D1) : sous le plancher d'historique d'un lecteur, la passerelle sert la page
  la plus récente (ADR-038 : « ne plus servir n'est pas supprimer »). Et rien n'efface le clair d'un message qui n'est plus marqué
  supprimé, pas même le mot de la passerelle : la décision « encore marqué supprimé ? » se prend DANS l'écriture (`commitUnder`).
- **Une suppression du même message encore en route possède la pierre tombale** (D3 ; audit 3, constat 6). Sur les DEUX chemins
  — le drainer qui règle la ligne qu'il vient d'épuiser, et le rejeu —, une ligne dont le message a une autre suppression en file
  ou en vol (`OutboxRepository.hasUnsentRow`) est marquée réglée SANS lecture : la suppression en route décide pour elle-même. Le
  rejeu marque aussi réglée, sans lecture, une ligne dont le message n'est plus marqué supprimé (un règlement antérieur l'a rendu
  vivant) ; une mort entre `markUndeleted` et `markSettled` retombe dans ce cas.
- **Le budget de 15 s ne borne que la requête** (D2) : `readBack(networkBudgetMillis)` pose le délai autour de l'appel réseau,
  jamais autour de l'ingestion d'une page déjà servie.
- **La file retient une suppression dont le règlement n'est pas marqué, contre ses DEUX collecteurs** (F1 ; audit 3, constat 2).
  `DELETE_MESSAGE` est jetable sur l'hypothèse « effet déjà défait », fausse tant que le règlement n'a pas fini. La retenue est
  un `OutboxTerminalHold` injecté dans `OutboxRepository` (`RefusedDeletionHold`, borne `UNSETTLED_DELETION_BOUND_MS` de 30 jours)
  et interrogé par ses deux collecteurs : `purgeDiscardableTerminalRows` (reprise au démarrage, 10 min) ET `collectExhausted`
  (passe quotidienne de `RetentionWorker`, 7 jours). Tenue par la seule reprise, la ligne partait avec la passe quotidienne dès
  le huitième jour, et le rejeu ne la voyait plus. Témoin : `RefusedDeletionSurvivesRetentionTest`, par
  `OutboxBootRecoveryHook` et par `MessageRetentionPurger.run`.
- **Le rejeu part de son vrai déclencheur** : l'ouverture de session attache les `RealtimeBinding`
  (`RealtimeSessionCoordinator`), le rejeu parmi elles. Témoin : `RefusedDeletionSurvivesRetentionTest`.
- **Les règlements d'UNE ligne se suivent** : un verrou par cmid (16 bandes, process-wide) sérialise le drainer et le rejeu ; le
  second entrant retrouve la ligne marquée et ne relit ni ne décide.
- **Ce que la règle coûte, assumé, et sa borne RÉELLE** (audit 4, constat F1). Contre la passerelle de production, une
  suppression déjà appliquée dont la réponse s'est perdue (ou faite depuis un autre appareil pendant une absence) s'épuise sur un
  404 sans code, lu `HTTP_404`, donc muet. Sa pierre tombale reste et rien n'est effacé. **Rien ne la règle ensuite, et la
  promotion de #22475 n'y change rien**, pour trois raisons :
  - le rejeu RELIT le refus stocké (`replaySettlement` → `settleLocked` → `deletionRefusal(row.lastError)`), il ne renvoie
    jamais le DELETE ;
  - la relecture ne sert jamais un message supprimé (la liste filtre `deletedAt: null`) ;
  - la file hors ligne de la passerelle saute l'auteur sur tous ses appareils (`isActor`), donc l'événement ne lui est jamais
    rejoué.

  La ligne est relue à chaque ouverture de session pendant 30 jours (une lecture par ligne non réglée, la file étant
  plafonnée), puis collectée. La pierre tombale et, s'il y en a un, le clair au coffre restent. Seuls les rattrapent l'écho
  vivant (une socket ouverte à la diffusion), l'élagage de la fenêtre récente, la suppression de la conversation, l'effacement
  du compte ou #19423.

  La population est étroite :
  - **Message en clair** : la pierre tombale est le bon état final, et `deleteOptimistic` a déjà vidé le contenu. Le coût se
    réduit à une relecture par session.
  - **Clair au coffre** : seule une ligne scellée d'une conversation qu'Android ne tient plus pour e2ee (rétrogradée avant
    #12949) est concernée. Dans une conversation e2ee, la suppression voyage en signal signé (`ChatViewModel.deleteForEveryone`),
    et le signal reçu retire lui-même le clair du coffre (`E2eeEnvelopeOpener.applyDeletion`, #18981).

  Renvoyer le DELETE une fois par session pour une ligne muette, pour qu'une passerelle à jour la règle : #22567. Un message
  vivant sous le plancher d'un lecteur, refusé sans code, garde sa pierre tombale chez ce lecteur. Un clair qui s'attarde se
  rattrape ; un message supprimé rendu vivant, en clair, ne se rattrape pas.
- **Reste, par issues** :
  - la marque positive de purge d'un fil, au lieu de deux absences, pour A2 (#22340) ;
  - `keepOnly`, qui efface une marque posée entre l'instantané et l'écriture, et `markSettled`, non borné par le ticket de
    compte (#22424) ;
  - le code du 403 servi après la recherche (#22507) ;
  - le renvoi du DELETE d'une ligne muette (#22567).

  Le code `MESSAGE_NOT_FOUND` (critère (2) de #22341) est sur `dev` depuis #22475. Il n'atteint la production qu'avec sa
  promotion, et seulement pour une suppression qui s'épuise APRÈS elle.

## ADR-040 — Une personne se garde une fois : le cache de personnes, et `identity-ref` annoncé requête par requête (#23241, #23275, #23296)

Décision transverse : `packages/shared/decisions/2026-12-10-une-personne-se-sert-une-fois-le-client-la-garde-23237.md`. Miroir
iOS : `KnownPeopleCache`, `IdentityRefResolver`, `ConversationIdentityHydrator`.

- **Le cache** : `KnownPeopleStore` (`sdk-core/.../identity/`), table `KnownPeopleTable` (`:core:model`, prouvée par
  `jvm-check`) bornée à 4 000 personnes, éviction par débordement vers 90 % en gardant les plus récemment vues ; une version
  d'identité différente remplace l'entrée entière (contour retiré compris), une observation sans version ne retire rien. Lue
  sans attente (référence atomique), persistée dans `keyed_json_cache` (base SQLCipher, donc chiffrée, écriture différée de
  2 s sous le ticket du compte), relue hors du fil appelant, vidée avec le compte (`PerAccountCache` + `clearAllTables`).
- **Alimentation** : toute page de `GET /conversations` apprend les comptes qu'elle sert entiers (`ApiParticipant.user`, champ
  désormais décodé, sa version comprise).
- **`identity-ref` ne part que sur les requêtes qui savent compléter** : la capacité n'est jamais dans
  `ClientCapabilities.declared`. Elle est ajoutée par `ClientCapabilitiesInterceptor` à une requête étiquetée `IdentityRefOptIn`,
  et seule `IdentityRefConversationListApi` (lecture de la liste par `ConversationCacheSource`) porte l'étiquette. Les autres
  lecteurs de `GET /conversations` (partage, `sharedWith`, `directWith`) reçoivent la charge entière sans rien changer : la
  couverture des surfaces est vraie par construction, pas par inventaire. Écarté : l'annonce globale, qui aurait exigé de
  compléter chaque lecteur présent et futur.
- **Rien de réduit n'atteint Room** : la page se complète AVANT écriture (`ConversationIdentities.hydrate`). Une personne non
  résolue (route d'identités en échec, `429 IDENTITY_LOOKUP_BUDGET_EXCEEDED`, `503 IDENTITY_LOOKUP_BUDGET_UNAVAILABLE`, absente)
  fait relire la MÊME page sans l'étiquette, servie entière (#23296). Ces deux refus ne sont jamais rejoués par
  la couche de rejeu (`RetryDecision.NEVER_REPLAYED_IDENTITY_BUDGET_CODES`).
- **Résolution** : `IdentityRefResolver`, lots de 100, une requête en vol par identifiant partagée entre appelants concurrents,
  cache intact sur échec.
- **Drapeau** : `IdentityRefAnnouncement` (`SharedPreferences` `meeshy_flags`, clé `identity_ref`), actif par défaut comme
  iOS ; `false` rend la charge d'avant.
- **Hors de ce lot** : l'auteur du dernier message (`lastMessage.sender`) n'est pas décodé par Android, donc sa réduction ne
  retire rien d'affiché ; les surfaces qui n'ont qu'un identifiant (notifications, cartes) ne lisent pas encore le cache, et il
  n'est alimenté que par la liste des conversations.

## ADR-041 — La connexion tient en un bouton, l'inscription au repos en deux puces (2026-12-15, #23997, #23998, parent #23995)

Directive porteur du 2026-12-15 : entrer doit être court, cohérent et sans explication au repos ; le détail vit dans les
conditions d'utilisation. Miroirs : iOS (`apps/ios`, écrans `Login` et `Signup`) et web (`apps/web/src/routes/login.tsx`).

- **Un bouton, une porte lue de la saisie** : `LoginDoor` (`:core:model`, prouvée par `jvm-check`). Mot de passe non vide ⇒
  `Password` (le chemin `AuthViewModel.login()` d'avant, inchangé : second facteur, vérification en attente, comptes gardés,
  « Rester connecté »). Sinon identifiant qui est une adresse (même validation que `SignupFieldValidation`) ⇒ `EmailCode`.
  Sinon ⇒ `NeedsPasswordOrEmail` : rien ne part, le formulaire dit « Saisissez votre mot de passe, ou votre e-mail pour
  recevoir un code. ». « Continuer » est actif dès qu'un identifiant existe (`LoginDoor.canContinue`).
- **Le code par e-mail ne reçoit pas de second écran** : `AuthViewModel.continueLogin()` appelle
  `AuthRepository.requestEmailCode` (lié à l'appareil), dépose `SentEmailCode` dans `LoginHandoffs.sentEmailCode` et émet
  `LoginEffect.OpenEmailCode` ; `LoginScreen` ouvre `Routes.MAGIC_LINK`, dont `MagicLinkViewModel` adopte l'envoi et s'ouvre
  sur l'attente du code. C'est le relais que « C'est moi » de l'inscription employait déjà. Écarté : une saisie de code
  réécrite dans l'écran de connexion (deux attentes à tenir).
- **« Mot de passe oublié ? » ne paraît qu'après un refus du mot de passe** (`LoginDoor.offersForgotPassword` : refusé ou
  trop de tentatives ; jamais hors ligne ni sur une erreur technique), et s'efface quand l'identifiant change. Le lien « Se
  connecter par e-mail » quitte l'état de repos ; `MagicLinkSheet` reste pour les App Links et l'attente.
- **Le formulaire du compte enregistré choisi ne change pas** : il exige toujours le mot de passe (`canSubmit`, `login()`).
- **Inscription, repos sans note** : aucune phrase permanente sous un champ (aide du numéro, explication du mot de passe
  retirées) ; les refus de champ restent, la phrase légale est la seule ligne sous le bouton.
- **Deux puces au lieu de la carte dépliée** : `SignupIdentityChips` (`@pseudo`, langue de lecture), 48 dp, décrites pour
  TalkBack. La puce d'identité ouvre la carte d'édition (nom, pseudo, mot de passe facultatif). La carte s'ouvre d'elle-même
  quand elle porte quelque chose à corriger (`SignupUiState.identityNeedsAttention` : pseudo pris, nom ou mot de passe
  refusé, identité indéfinie) et ne se referme alors pas : lois `SignupPhases.identityEditorOpen` / `identityEditorAfterTap`.
- **Un seul bouton « S'inscrire »** : l'entrée « Valider mon compte maintenant » et la session tenue derrière elle quittent
  `SignupViewModel` (`validateNow`, `applyHeld`). La charge `RegisterRequest` ne perd aucun champ.
- **Ce qui reste, volontairement** : « Ce n'est pas moi » (`claimEmail`) crée un compte sans session et attend un code ; la
  carte garde donc ses états `AwaitingCode` et `Verified` (`SignupCodeStep`, `SignupVerifiedStep`), atteints par ce seul
  chemin.
- **`signup_phone_conflict`** dit désormais « saisissez-en un autre ou connectez-vous », comme iOS : le numéro est requis,
  « laissez-le vide » envoyait dans une impasse.
- **Chaînes** : les nouvelles vivent dans `strings_entree_un_geste.xml` (sept langues, réservées dans
  `i18n/manifest/auth.d/entree-un-geste-23997.json`). Cinq clés générées que l'écran ne lit plus
  (`signup_phone_benefit`, `signup_validate_now`, `signup_language_pill`, `signup_language_change`,
  `login_username_label`) quittent le manifeste et `strings_generated.xml` ; `login_magic_link` y reste tant qu'un témoin
  iOS (`EmailSignInWordingTests`) épingle `auth.login.passwordless` au catalogue ; les trois clés iOS orphelines des deux côtés
  (`auth.signup.phone.benefit`, `auth.signup.language.change`, `auth.signup.card.validateNow`) quittent le catalogue.
- **Hors de ce lot** : `ProvenSessionOpener.hold` / `installHeld` / `discardHeld` (`sdk-core`) n'ont plus d'appelant dans
  l'application ; `SignupCodeStep.signedIn` est toujours faux, donc `SignupViewModel.onLinkOpenedElsewhere` n'a plus
  d'effet et `SignupProof.LINK` n'est plus produit. Leur retrait est un lot à part, avec un compilateur.

## ADR-042 — La carte dit moins : l'âge seul, la distance nue qui lance l'itinéraire, le cercle sur l'avatar (2026-12-15, #24046, jumelle iOS #24045)

- **La fiche d'une personne** (`PersonLocationCard`) : sous le nom, l'ÂGE seul de la position (`positionAge`, les mots de
  l'épingle hors ligne `map_pin_stamp_*`) ; plus de pastille de cercle (l'avatar le porte). La voix garde tout : l'en-tête
  dit `personSaid` (nom, cercle, mouvement · précision servie · âge).
- **La distance est le bouton d'itinéraire** : « (icône) 2,4 km », cible de 48 dp, rôle bouton, dite « Itinéraire, … de
  moi ». Une distance arrondie à la maille d'un partage flou s'écrit sans décimale (`formatShortDistance`) : sans le mot
  « environ », le chiffre ne doit pas promettre plus fin que la position servie.
- **« Itinéraire » ne se perd pas** : il quitte ⋯ quand la ligne de distance le porte, et y reste quand elle est absente
  (ma position inconnue) — `PersonCardLayout.of(actions, distance)`, iso `directionsBehindMore` (iOS). ⋯ s'absente s'il n'a
  rien à ouvrir. L'action d'accessibilité « Itinéraire » reste sur l'en-tête dans les deux cas.
- **Lancement** (`PersonDirections`, `openDirections`) : `geo:` dans le sélecteur du système s'il existe une application
  de navigation (`resolveActivity`, d'où le `<queries>` `geo` du manifeste de `:feature:contacts`), sinon la page web
  `https://www.google.com/maps/dir/?api=1&destination=…`, en silence.
- **Rangées d'une zone** : sous le nom, la distance à moi, nue ; sans ma position, celle à la zone (iso
  `UnifiedMapPublicationCopy.distances`). Le trait de moi à la personne porte la même distance nue.
- **Ma carte** : « (œil barré) Personne », « (œil) N » (`ownStatusShown`, `ownStatusGlyph`) ; la phrase reste à la voix
  (`ownStatusText`, `map_self_status_nobody_spoken`). La capsule « Visible par N personnes » de la carte ne change pas.
- **Minicartes** : la légende de `ProfileWhereHero` est l'heure seule (`profileWhereLegend`) ; l'aperçu d'un ami n'écrit
  plus le cercle (`PreviewDetail`), la voix le garde.
- **Chaînes** : `location_map_fresh_live`, `location_map_fresh_stale`, `map_zone_from_me`, `map_zone_from_me_about`
  quittent les sept langues et le manifeste ; `profile_where_hero_last_known` suit la clé iOS `locationMap.lastKnown`
  (`profile.where.hero.lastKnown` a quitté le catalogue) et ne sert plus qu'à la voix.
- **Hors de ce lot** : la batterie servie sur la fiche (iOS la pose après le nom ; Android ne la montre pas, #22569) ;
  `FriendPreview.openDirections` garde son lancement direct, sans sélecteur.

## ADR-043 — Les profils et les amis disent moins : l'avatar porte le cercle et la batterie, l'icône porte le mot (2026-12-15, #24050, jumelle web #24048)

- **La rangée d'un ami** (`FriendRow`, loi `FriendRowLaw.detail`) : le cercle ne s'écrit plus sur la ligne de détail, la
  pastille de l'avatar le porte ; `FriendRowDetailPart.Link` et `shownLink` quittent la loi. Restent « (épingle) 3,2 km »
  (`BloodDistanceWords.figure`, la distance nue) et « (horloge) il y a 2 h » (`contacts_list_seen_*`). La phrase TalkBack
  garde tout : le cercle, « à 3,2 km » dit en entier, « Vu il y a 2 h » (`contacts_list_last_seen_*`).
- **L'aperçu d'un ami** (`FriendPreview`) : la batterie n'a plus de pastille, la capsule de l'avatar la montre une seule
  fois ; le nom la dit (`previewNameSpoken`). La pastille de distance d'un Sang écrit la distance nue derrière l'épingle.
- **Le bandeau d'une demande** (`ConnectionContextRow`) : « (horloge) Demande envoyée », « (personne +) Demande reçue »
  (`profile_connection_context_*_short`) ; le nom est dans l'en-tête, la phrase entière reste la description lue.
- **Face Liens sans lien** : « Aucun lien à partager » (`fiche_links_empty`, sept langues).
- **Ce qui reste, et pourquoi** (règle 7 de l'épure, les repères propres à Meeshy) : `circles_intro`,
  `circles_empty_subtitle`, `circles_locations_footnote`, `fiche_circle_common`, `fiche_circle_missing_*`,
  `fiche_links_hint`, `vitrine_as_subtitle`, `profile_language_primary_subtitle`, `profile_progression_subtitle`,
  `profile_voice_what` ; `shared_location_share_active` dit qui voit quoi jusqu'à quand, l'état d'un consentement.
- **Photos** : `ProfileScreensPhotoTest` (`:feature:profile`) et `FriendRowPhotoTest` (`:feature:contacts`), par
  `-Pmeeshy.profile.photos=record`, entrée `profile_photos` d'`android.yml`, artefact `android-profile-screens`. La face
  Actions entière ne se compose pas sans Hilt (Talkie, Bring, position) : la photo en prend le haut. `OurCircleContent`
  reçoit sa mini-carte par un emplacement (`where`) pour se composer sans magasin.
- **Hors de ce lot** : la batterie sur la fiche de carte (#22569).

## ADR-044 — La carte dit où l'on est et ne montre que ce qui sert à l'instant ; le talkie se voit sur tout le bloc ; le Bring ne compte plus (2026-12-15, #24074, #24075, #24076, jumelle iOS)

La référence est `apps/ios/decisions/2026-12-15-la-carte-dit-ou-l-on-est-et-ne-montre-que-ce-qui-sert-a-l-instant-24074.md`.
Ce qui en est repris À L'IDENTIQUE vit dans `:core:model` et se prouve sur une JVM nue (`./meeshy.sh jvm-check`) ; ce qui
est transposé à Compose est dit ligne par ligne.

- **Repris à l'identique (lois pures, `core/model/.../relation/`)**
  - `UnifiedMapPlaceTitle` : le grain au RAYON du cadre (≥ 400 km pays, 60 à 400 région, 6 à 60 ville, 0,8 à 6 quartier,
    en deçà lieu d'intérêt), l'ordre des replis (le plus large le plus proche, puis le plus fin, puis l'étendue d'eau), la
    maille de la mémoire (1°, 0,25°, 0,05°, 0,01°, 0,002°), 120 mailles (`UnifiedMapPlaceMemory`), 400 ms de calme.
  - `UnifiedMapChromeLaw` : le tableau situation × pièce, la priorité recherche > fiche > zone > ma fiche > repos, les
    fondus 120 ms (aller), 220 ms (retour), 200 ms (titre). `UnifiedMapDensity` : les cibles de dessin d'iOS.
  - `BringRemainingBadge` : rien à 2 et plus ou sans limite, « 1 » à un, l'état d'avant à zéro.
  - `TalkieSpectrumFieldLaw` : niveau fixe 0,5 animations coupées, voile de 6 % à 22 %, ruban à 40 %, naissance à 30 %.
- **Titre de lieu** (`UnifiedMapPlaceTitleView`, `UnifiedMapPlaceTitler`, `UnifiedMapPlaceTitleViewModel`) : deux `Text`
  superposés à même la carte (un contour `Stroke` de 1 dp et une ombre de 4 dp, puis l'encre), 20 sp `ExtraBold`, une
  ligne réduite jusqu'à 70 % (mesurée, Compose n'a pas de `minimumScaleFactor`), `heading()` pour TalkBack, aucun
  `pointerInput` ; `Crossfade` de 200 ms. Le géocodage passe par `PlaceGeocoder.place()` (`:sdk-core`, API 33+
  asynchrone, repli bloquant sur le fil d'E/S avant).
  - *Écart* : `Address` n'a ni `areasOfInterest` ni `ocean` / `inlandWater`. Le lieu d'intérêt se lit dans `premises`
    puis `featureName`, d'où sont écartés un numéro, une rue, un code postal, un plus-code et un nom déjà dit par un grain
    plus large ; hors de tout pays, `featureName` est l'étendue d'eau (`UnifiedMapGeocodedAddress.parts`). La région
    replie sur `subAdminArea`, la ville aussi.
  - *Écart* : les tuiles du plan restent claires dans les deux thèmes ; le titre s'y écrit donc foncé quel que soit le
    thème, et clair sur le satellite seulement (iOS : clair aussi en sombre, où MapKit assombrit le plan).
- **Chrome** (`MapChromePiece`, `UnifiedMapChromeScene`) : absente, la pièce ne se compose pas ; estompée, elle garde sa
  place et son opacité s'anime dans `graphicsLayer` (ni recomposition ni mesure pendant le fondu), ses enfants ne
  reçoivent plus le doigt et sa sémantique est retirée. Le geste se lit sur `TileMapView.onInteractionChange` (le doigt
  seul, pas un vol posé par l'app) ; l'écran ne lit pas cet état, seules les pièces le lisent, deux fois par geste.
  - *Écart* : une pièce estompée CONSOMME le toucher qui lui tombe dessus au lieu de le rendre à la carte (Compose n'a
    pas d'`allowsHitTesting(false)` pour un sous-arbre). Android n'a ni outil d'équipe ni recherche de lieu sur la carte :
    `STAFF_BUTTON` et `SEARCH` existent dans la loi, aucun écran ne les monte.
  - La pastille de précision de la personne choisie (propre à Android) passe SOUS la rangée de tête, en 28 dp : le titre
    tient la tête.
- **Rien de répété** : la capsule s'écrit « (œil) N » et s'absente quand ma fiche est ouverte ; ma poignée repliée ne redit
  pas le compte ; « Qui me voit » n'écrit plus le cercle (l'avatar le porte, la voix le garde) ; le trait de moi à la
  personne ne porte plus la distance ; la rangée de signaux sans rien à dire ne se monte plus.
- **Densité** : boutons ronds du chrome et « replier » 44 → 36 dp ; action de fiche (`MapCompactAction`) disque 56 à 64 →
  36 dp, colonne 76 × 88 → 48 × 56 au moins, mot 12 → 11 sp, sur UNE ligne de colonnes égales ; avatar de fiche 48 → 40 ;
  pastilles 28 → 22 ; rangées de personne 64 → 52 (avatar 44 → 36) ; écart et marge de fiche 12 et 16 → 8 et 12 ;
  ⋯ 24 → 18 dp. La cible reste à 48 dp (44 pt sur iOS). `MeeshyLabeledAction` (K32) ne descend pas sous 56 : la carte
  compose son action dense avec le disque du kit, comme iOS.
- **Talkie** (`TalkieSpectrumField`, `:sdk-ui`) : un `Canvas` qui seul lit `TalkieLevelMeter.outgoing` à chaque image,
  dans le dessin ; `AnimatedVisibility` (fondu + échelle depuis le bouton). Le bloc du profil n'a plus ni fond ni
  enveloppe ; la fiche de carte reçoit le champ par `LocationMapActions.talkieField`, posé par `PersonCardSurface`.
  - *Écart* : Android n'a pas le registre à 120 bandes d'iOS. Le spectre est celui du direct de l'en-tête
    (`TalkieWaveLaw.mirroredBarHeights`), nourri du NIVEAU réel du micro, étendu d'un bord à l'autre. Le bouton du profil
    reste la capsule existante : le médaillon et l'orbe d'iOS ne sont pas portés ici.
- **Bring** : `ProfileBringRow` (bouton à cloche, pastille), `ProfileBringTile` (fiche de carte), `ChatHeaderBringButton`
  (en-tête d'un direct). Le compte ne s'écrit plus nulle part ; `bring_remaining` et `bring_unlimited` ne servent plus
  qu'à la voix (`stateDescription`).
- **Chaînes** : aucune clé ajoutée ni retirée, comme iOS.
- **Photos** : `MapScreensPhotoTest` (entrée `map_photos`) reçoit le titre aux grains ville et quartier (plan, image), la
  fiche dense sous le spectre (niveau injecté) et l'action Bring à un, deux et sans limite, en clair et en sombre.

## ADR-045 — Les clés du Kernel vivent en mémoire seulement : pas d'Android Keystore tant que rien ne se garde d'une session à l'autre (2026-12-18, #24428, relecture de la PR #24478)

**Contexte.** La spécification du coffre Android (#21489) nommait « Keystore Android ». La conception § 5.3
(`docs/product/kernel-attachements/conception.md`) ne prescrit pas de Keystore : la clé maîtresse et les clés de dossier
se déballent à l'ouverture, sous une clé dérivée de l'`export_key` OPAQUE, et ne servent que le temps d'une ouverture.
iOS ne les garde pas non plus (`KernelVaultModel`, aucun trousseau).

**Décision.** Aucune clé du Kernel n'est persistée sur Android. Elles vivent dans `KernelKeyRing` (`:core:kernel`) et
s'effacent quand on sort (écran quitté, arrière-plan, verrouillage, `kernel:state` d'un autre appareil) ; le clair ne vit
que dans la composition. Rien ne se range dans l'Android Keystore, parce qu'il n'y a rien à y ranger : le Keystore
protège une clé qui DOIT survivre au processus, et celles-ci ne le doivent pas.

**Ce qui le tient.** `KernelNoDiskTest` (`:feature:kernel`) lit les sources du cœur, de l'écran et du transport, refuse
toute API qui ferait sortir une donnée de la mémoire du processus (disque, préférences, base, Bundle d'état sauvegardé,
`SavedStateHandle`, journal système — `Log`, `Timber`, `println` —, `FileProvider`, `ContentResolver`, presse-papiers —
`ClipboardManager`, `LocalClipboard`), et nomme une par une les trois
exceptions bénignes de l'état sauvegardé (un drapeau, la puce choisie, la position de défilement). Ses trois racines sont
des entrées de sa tâche de test : un lot qui ne touche que l'une d'elles le rejoue.

**Ce qui ferait revenir sur la décision.** Tout besoin de GARDER une clé d'une session à l'autre : un déverrouillage
biométrique, une ouverture sans code dans une fenêtre de grâce, un dépôt hors ligne chiffré pour plus tard. La clé gardée
irait alors dans l'Android Keystore (clé non exportable, `setUserAuthenticationRequired` pour la biométrie, invalidée à
l'ajout d'une empreinte), et ce choix passerait par l'agent `auditeur-adversarial` avant toute fusion.

**Statut.** accepté par le lot ; à trancher par l'agent `auditeur-adversarial` avant la fusion du lot dans `dev` (lot
sensible : cryptographie). Cet ADR n'est pas un audit cryptographique tiers.

## ADR-046 — L'en-tête Chats / Feed ne cède rien au défilement : la bande de stories a sa rangée sous lui (2026-12-18, #24573, jumelle iOS)

**Contexte.** La bande d'anneaux compacte (`PinnedStoryTrailBand`) se révélait DANS la rangée de l'en-tête : elle prenait
la place du titre (opacité à zéro, retiré de l'arbre d'accessibilité), la barre repliée montait de 44 à 60 dp pour la
loger, et les boutons de droite se masquaient et se désactivaient tant que la liste bougeait. Directive du porteur du
2026-12-18 : « La barre header où on lit Chats et Feeds avec les boutons à droite doit toujours rester visible. C'est la
barre des stories qui doit se réduire. » Elle remplace la clause F4 de #15537 et la directive du 2026-08-13.

**Décision.**
- **La rangée de l'en-tête ne cède rien.** Sur Chats et sur le Feed, le titre et tous ses boutons restent affichés, lus
  par TalkBack et touchables à tout instant du défilement. Le titre rétrécit toujours avec le repli (64 → 44 dp), son
  opacité reste à 1. L'en-tête d'une conversation ouverte n'est pas concerné.
- **La bande a SA rangée, sous la barre, d'un bord à l'autre.** Même courbe qu'avant (78 → 148 dp de défilement), hauteur
  = 48 × révélation, gestes au-delà de 0,6. Sa marge de fin est sa marge de début : plus rien ne la couvre.
- **La barre repliée fait 44 dp, bande ou non.** Le chrome épinglé une fois la liste défilée fait donc 44 + 48 = 92 dp.

**Loi** (`:core:model`, miroir de `CollapsibleHeaderMetrics` du SDK Swift, mêmes noms) : `PINNED_BAND_REVEAL_START` (78),
`PINNED_BAND_REVEAL_END` (148), `PINNED_BAND_HEIGHT` (48), `PINNED_CHROME_HEIGHT` (replié + bande),
`pinnedBandReveal(scrollOffsetDp)`. `effectiveCollapsedHeight` ne connaît plus que le slot central. Sont retirés :
`INLINE_ACCESSORY_*`, `ACCESSORY_COLLAPSED_HEIGHT` (60), `ACCESSORY_TRAILING_CLEARANCE`, `inlineAccessoryReveal`.
`PinnedBandReveal` et `LentilleMetrics.Rail.pinnedChromeHeight` lisent ces cotes, ils ne les recopient pas.

**Montage.** Le slot de `CollapsibleHeader` s'appelle `pinnedBand` (ex `titleAccessory`) et se pose dans la colonne de
l'en-tête, entre la barre et `accessory`. Chats et Feed montent l'en-tête dans le `topBar` de leur `Scaffold` : la marge
du contenu et la ligne d'épinglage des en-têtes de section suivent la hauteur mesurée, donc la somme de la loi, sans
qu'aucun écran la recopie. L'entrée historique de `CollapsibleHeader` (celle de Chats et du Feed) n'a plus de paramètre
`actionsVisible` : ces deux écrans n'ont aucun moyen de masquer leurs actions. La forme complète le garde pour les écrans
qui masquent une action selon leur ÉTAT (`NotificationListHeader`), jamais selon le mouvement.

**Ce qui le tient.**
- `CollapsibleHeaderMetricsTest` et `PinnedBandRevealTest` (`:core:model`, rejouables par `./meeshy.sh jvm-check`) : la
  courbe, 44 dp repliés quelle que soit la révélation, 92 dp de chrome épinglé.
- `PinnedHeaderRowSourceGuardTest` (`:core:model`, garde de source, hôtes dérivés) : aucun écran à rail ne relit le
  mouvement pour masquer son en-tête, l'en-tête ne retire jamais son titre, la bande n'a pas de marge de fin à elle,
  aucune cote de l'ancien montage ne revient.
- Témoins Robolectric, prouvés par la CI seulement : `CollapsibleHeaderPinnedBandTest` (`:sdk-ui`), `FeedHeaderTest`,
  `FeedHeaderCollapseStateTest`, `ConversationListScreenScrollTest`, `PinnedStoryTrailBandTest`.

## ADR-047 — Une colonne Room lue en enum se replie à la lecture, et le repli neutre dépend de ce que l'enum gouverne (2026-12-20, #25089, jumelle iOS #25049 / #25058)

**Contexte.** Une colonne qui porte le `name` d'un cas d'enum devient indécodable dès qu'elle contient une
valeur que ce build ne connaît pas : un cas retiré, ou un cas gravé par une version plus récente avant un
retour en arrière. Le SDK Swift s'est donné la propriété aux cycles 316 et 317 ; côté Kotlin, rien ne la
tenait, et la propriété valait pour une plateforme sur deux.

**Ce que la mesure dit de Room.** Room ne décode AUCUN enum ici : zéro `@TypeConverter` dans tout
`apps/android`, zéro colonne d'enum sur les 32 entités (198 colonnes, toutes scalaires ou optionnelles). Le
risque n'est donc pas dans Room — **il est tout entier dans les MAPPEURS**, et c'est `valueOf` qui lève. La
forme du remède iOS ne se transpose pas ; l'exigence, si.

**Décision.**
1. Dans un site qui lit une entité Room (receveur ou paramètre), aucune conversion qui LÈVE :
   ni `E.valueOf(x)`, ni `enumValueOf<E>(x)`, ni `E.entries.first { … }`, ni `E.values().first { … }`.
   Le remède est un repli de lecture (`fromDiskValue` rendant `null`) ou une purge déclarée.
2. **Le repli ne RÉÉCRIT rien.** La valeur reste sur le disque telle quelle : réinstaller le build qui la
   connaît la retrouve intacte. Un repli de lecture n'est pas une migration — il est réversible.
3. **La valeur du repli dépend de ce que l'enum gouverne.** `sendState` DÉCORE une bulle : il se replie sur
   `SYNCED`, ce que `null` signifie déjà, parce que `SENDING` ferait tourner la bulle sans fin et que `FAILED`
   inviterait à RENVOYER — un doublon payé pour une décoration. `state` GOUVERNE une dépêche : il se replie
   sur `EXHAUSTED`, le seul état qui ne prend aucune initiative, parce que `PENDING` ferait dépêcher une
   ligne sous une sémantique illisible et qu'`INFLIGHT` la ferait remettre à `PENDING` par le balayage des
   lignes rassises.
4. **La propriété est DÉRIVÉE, pas listée** : `scripts/check-room-enum-column-fallback.mjs` croise les
   entités `@Entity` et leurs colonnes avec les déclarations qui les lisent. Aucune colonne n'est nommée dans
   la garde, et son auto-test (`--self-test`) exige qu'un relevé vide ROUGISSE — un relevé vide rend zéro
   contrevenant, et zéro contrevenant a la forme d'une autorisation.

**Ce que ça a coûté quand ça manquait.** Les deux seuls sites du dépôt étaient les deux qui comptent le plus.
`MessageRecordMapper` décode une LISTE (`MessageCacheSource` la projette d'un coup, sans `runCatching` par
ligne) : une bulle indécodable emportait **le fil entier**, et l'écran retombait sur le réseau pour un contenu
qu'il tenait déjà en cache. `OutboxEntity.stateEnum` est lu par `OutboxDrainer.drainLane` dans le `filter` qui
précède sa boucle : une ligne indécodable arrêtait **toute la lane** — et une lane de messages porte les
envois d'une conversation, en FIFO strict. Dans les deux cas, le voisin immédiat était déjà protégé
(`kindEnum` rend `null` et se dit « jamais `valueOf`, qui lève » deux lignes au-dessus de `stateEnum` ;
`LocalMessageHydration` enveloppe son `toLocalMessage` dans un `runCatching`), ce qui est la signature d'un
défaut qu'on ne trouve pas en cherchant « qui applique la règle ? ».

**Ce qui le tient.** `scripts/check-room-enum-column-fallback.mjs` (+ `--self-test`), joué par le job
« Graphe des modules Android » d'`android.yml` ; `MessageUnknownSendStateTest` et `OutboxUnknownStateTest`
(`:sdk-core`, Robolectric, prouvés par la CI).

## ADR-048 — Le filtre de la bannière d'un appel audio ne se dessine pas, et l'aperçu de l'appelant ouvre le plein écran (2026-12-21, #25501, jumelle iOS `CallInAppBannerView`)

**Contexte.** Pour un appel audio, le tiroir « Filtre » ne contenait que la puce « Isolation vocale activée », posée sans geste (`onClick = null`) : un contrôle inerte. iOS y ouvre le sélecteur système des modes du micro, qu'Android n'a pas. L'en-tête de la bannière ne répondait à aucun toucher, alors qu'iOS ouvre le plein écran au toucher de l'aperçu.

**Décision.**
- **Appel audio : « Filtre » n'est pas dessiné** (`CallInAppBannerRule.controls/shown`). Rien n'y est réglable : la chaîne audio porte bruit, écho et gain sans sélecteur, et un réglage de suppression de bruit propre à la bannière serait une promesse sans effet mesuré. Si un réglage réel arrive, il revient avec son issue.
- **Appel vidéo : le tiroir ne porte que les looks** (`filterTray` rend des `VideoFilterPreset`). La voix isolée se DIT en texte d'état (`statesVoiceIsolation`), jamais en puce touchable.
- **L'aperçu de l'appelant (ou son avatar, quand aucun aperçu ne joue) est un bouton**, comme iOS `Button(action: actions.expand) { preview }` : il appelle `onExpand`, qui montre l'appel QUI SONNE ENCORE en plein écran (`IncomingCallScreen`) **sans le décrocher** — iOS `expand` ne fait que `displayMode = .fullScreen`. Il est lu « Plein écran » par TalkBack (`call_group_fullscreen_enter`, déjà traduit). Le nom et le bouton du son de l'aperçu restent hors de lui, comme sur iOS.
- **Décrocher en grand reste un geste DÉCIDÉ** : seule la poignée tirée loin (iOS `openStep`) appelle `onOpen`, décroché puis plein écran. *Correction du 2026-12-21 (#25564, relecture Fable)* : la première version de cet ADR câblait le toucher sur `onOpen` — un toucher de 48 dp annoncé « Plein écran » ouvrait le micro. Le toucher (`expand`) et le tirage (`openStep`) sont deux gestes iOS distincts, et seul le second répond.

**Preuve.** `CallInAppBannerRuleTest`, `CallInAppBannerSemanticsTest` (le toucher appelle `onExpand`, jamais `onOpen` ni `onAnswer`) ; compilation jugée par `android.yml` en `workflow_dispatch`.

---

## ADR-049 — L'atelier « Imager » offre ses réglages par une loi, et une seule porte l'ouvre (2026-12-23, #25967, ensemble #25964)

**Contexte.** Huit onglets montraient des réglages sans effet sur la carte affichée, et chaque point d'entrée ouvrait la feuille
à sa façon, le son du fil jouant encore dessous. Le contrat commun aux trois clients est `docs/product/imager-vue-finale.md`,
ses vecteurs `packages/shared/fixtures/imager/`.

**Décision.**
- `ImagerFacets`, `ImagerParts`, `ImagerLink` et `CardFraming` (`:core:model`, purs) décident seuls de ce qui s'offre, de ce qui
  reste visible, de l'adresse et du cadrage. L'écran dessine la facette ouverte et ne décide rien.
- Le FORMAT (style, place, agencement, forme du lien) se garde d'une carte à l'autre. Les choix tenant au contenu (éléments
  masqués, visuels retirés, cadrages) vivent dans `ImagerChoices` et ne s'enregistrent jamais.
- `ImagerCard` est l'unique passage du contenu à l'entrée du peintre : aperçu, vignettes, galerie, image et vidéo la partagent.
- `ImagerDoor` est l'unique porte. Elle appelle `PlaybackCoordinator.stopAll()` ; les surfaces de scène, de réel et de story, qui
  ne sont pas inscrites à ce registre, se mettent en pause par `LocalImagerPresence` et reprennent à la fermeture.
- La première peinture part de la mémoire. Un export attend l'aperçu d'une adresse deux secondes au plus.

**Écarté.** Inscrire les lecteurs de scène au registre : `stopAll()` y serait sans reprise, et une story couverte doit reprendre.

**Conséquences.** Un réglage nouveau s'ajoute dans la loi, avec son vecteur, avant l'écran. Android n'offre ni « Son » ni
« Extrait » : sa carte ne peint aucun son et ne sort pas de vidéo jouée.

**Preuve.** `ImagerVectorsTest`, `CardExportStateTest`, `CardExportStageTest`, `ImagerPresenceTest`, `CardExportViewModelTest`.

---

## ADR-050 — La vignette d'appel ne dit aucun état du lien, et « réseau perdu » garde son mot et son glyphe Android (2026-12-23, #25891, jumelles iOS #24308 et #26019)

**Contexte.** #25891 relevait qu'un appel réduit sans réseau disait « reconnexion » dans sa vignette pendant que le plein
écran disait « réseau perdu », et demandait que la vignette dise « réseau perdu » à son tour. La référence iOS tranche
l'inverse : par décision du porteur (#24308, 2026-12-17), la vignette ne garde que le micro coupé de l'autre et l'icône
du partage (`apps/ios/Meeshy/Features/Call/Models/CallReducedFrame.swift`, `abnormal: isPeerMuted ? .peerMuted : nil`).
La qualité et le lien se lisent en plein écran et sur la bannière du haut. Android montrait encore dans sa vignette la
reprise, le serveur perdu et la reconnexion de l'autre.

**Décision.**
- **La vignette ne lit aucun état du lien.** `CallReducedFrame.Input` ne reçoit plus que le micro coupé de l'autre, et
  `abnormal` vaut `PEER_MUTED` ou rien. `CallStateIcons.mostSerious`, qui ne servait qu'à elle, est retiré. Son hôte
  (`MinimizedCallVignette`) ne lit plus ni `signalingDegraded` ni `networkLost`. L'incohérence de #25891 se résout donc
  par l'autre bout : l'appel réduit ne dit plus rien du lien, et ne peut plus contredire le plein écran. C'est la première
  moitié de #24335. La réouverture sans trou reste à #24335.
- **Le réseau perdu du plein écran garde « Réseau perdu » et `MeeshyIcons.WifiOff`**, au lieu de « Signal très faible » et
  `wifi.exclamationmark`. Trois raisons :
  - iOS déclare `networkLost` sans le produire, puisque `CallStateIcon.statusRow` ne le rend jamais. Il n'y a donc pas de
    comportement iOS à copier, seulement une déclaration.
  - Le mot qu'iOS lui prête est `call.quality.lost`, le libellé d'un NIVEAU de qualité. Il a été adouci exprès parce qu'un
    appel seulement dégradé atteint ce niveau (`CallSignalGlyph.swift`, doc de `accessibilityLabel`). Sur un appareil qui
    n'a plus de réseau, il dirait moins que la vérité.
  - `wifi.exclamationmark` est déjà, dans la capsule, le glyphe du réseau faible de l'AUTRE (iOS
    `CallView+Header+Capsule.swift`, Android `MeeshyIcons.WifiProblem` dans `CallHeaderBar.kt`). Le reprendre ferait dire
    la même image à deux états. `WifiOff` est le pendant de `wifi.slash`, le glyphe hors ligne du SDK iOS.
- **iOS produira l'état** : #26019. Si iOS y garde son mot et son glyphe en l'écrivant dans `apps/ios/decisions.md`,
  Android s'aligne sur ce choix.

**Preuve.** `CallReducedFrameTest` (seul le micro de l'autre fait l'icône), `CallVignetteLinkStateTest` (rendu : pendant
une coupure, la vignette ne dit ni la reconnexion, ni le réseau perdu, ni le serveur perdu, ni la reprise de l'autre, et
garde le micro coupé) et `CallVignetteWiringTest` (ni l'hôte ni la vignette ne lisent un état du lien). Compilation jugée
par `android.yml`.

---

## ADR-051 — La profondeur d'un fond se lit tolérante, se resserre à sa surface, et se peint sous une tuile devenue transparente (2026-12-22, #25918, parent #25915, contrat `packages/shared/types/appearance-design.ts`)

**Contexte.** Le contrat d'apparence gagne un bloc FACULTATIF `depth` : un dégradé de fond (`backdrop`) et jusqu'à deux couches de tuiles, chacune avec sa dérive dans `[0 ; 0,5]`. Le rendu de référence (`designToSvg`) peint : sous un motif ou une scène, le `backdrop` à la place de l'aplat, puis les couches de la plus lente à la plus rapide, puis la forme ; sous un dégradé, le dégradé puis les couches. Android rendait chaque tuile sur un aplat OPAQUE de la palette : rien de ce qui est dessous ne pouvait se voir.

**Décision.**
- **Lecture tolérante, étage par étage** (`AppearanceDepth.kt`) : bloc absent ⇒ `null` ; bloc illisible ⇒ `null`, le fond garde sa forme ; `backdrop` illisible ⇒ lui seul tombe ; une couche hors contrat (dérive, bornes de tuile, chemin) tombe SEULE. **Plus de deux couches DÉCLARÉES est un abus : la profondeur entière se tait** (comme `maxDeclared` d'une liste), jamais le fond. Les couches ont leur budget de chemins (24 000), à part de la tuile.
- **L'encre se resserre à la SURFACE, au décodage** (`AppearanceDesign.servedOn`, appelé par le catalogue embarqué et par les contrats servis) : le modèle accepte 0,32 (bannière), un fond n'en garde que les couches ≤ 0,12, une par une. Le même appel retire un `backdrop` posé sous un style `gradient` (le contrat le refuse ; `AppearanceDesign.backdrop` le garde aussi pour tout autre appelant).
- **Une tuile se rend transparente hors de ses traits**, comme le `<pattern>` du SVG : l'aplat est déjà le fond de la vue, le rendu sans profondeur est donc inchangé. Chaque couche se rend par le même `AppearanceTileRenderer` (cache borné, ×2) sous sa propre clé (`AppearanceTilePlan.layerKey`).
- **Chaque couche droite dérive à SA dérive** (`driftOffset(scroll, période, ratio)`, la tuile gardant 0,25), par `graphicsLayer` lu au dessin ; une couche tournée ou à dérive nulle reste fixe ; sous « Réduire les animations », l'hôte passe `null` et tout reste fixe.
- **Un ancien client lit un catalogue qui porte `depth`** : `AppearanceCatalog`, `ServedAppearanceContract` et `ServedAppearanceContractStore` décodent avec `ignoreUnknownKeys = true` (le catalogue porte déjà la clé `fit`, inconnue du modèle Kotlin), et les listes tolérantes relisent avec ce même `Json`.

**Preuve.** `AppearanceDepthTest` et `AppearanceTilePlanTest` (`:core:model`, `./meeshy.sh jvm-check -PjvmCheckModelOnly`), qui tiennent sur le vrai catalogue — aucune couche déclarée perdue, encre de chaque couche de fond entre 0,06 et 0,12 ; le rendu Compose (`AppearanceDesignView`, `AppearanceTileRenderer`) n'est prouvé que par `android.yml`.

---

## ADR-052 — « Imager » joue : un extrait, un son peint, une vidéo ou un GIF, et des noms tus avant le peintre (2026-12-23, #26088 ; complète ADR-049, dont la phrase « Android n'offre ni Son ni Extrait » ne vaut plus)

**Décision.**
- **Un nom tu n'atteint jamais le peintre.** `CardNaming` remplace nom et pseudo AVANT que `CardInput` existe ; le peintre ne reçoit que le mot « Anonyme » et la forme du masque. Le fil autour d'une réponse suit la citation, la réponse visée suit la réponse.
- **Le passage se règle par une loi** (`ImagerClipLaw`, `CardMotion`) : tout par défaut, un choix gardé par sortie et par média, six secondes au plus en GIF. L'aperçu, le MP4 et le GIF peignent par la même `CardMotionScene`/`CardRenderer`.
- **Le son n'est ré-encodé que par `AudioEditEngine`**, le découpage déjà en place ; ses échantillons AAC se recopient dans le MP4. Chaque image part dans le fichier dès qu'elle est peinte ; annuler efface le fichier et ne dit rien.
- **Un échange chiffré ou un auteur sans compte ne demande jamais l'aperçu d'un site externe** ; `sealed` n'a pas de défaut sur `CardSource`. Une publication Meeshy PUBLIQUE garde sa carte (#26089) ; une publication réservée ne s'écrit jamais sur une image.
- **La porte unique est gardée** par `ImagerDoorSourceGuardTest` (`:core:model`, rejouable sans SDK Android).

**Écarté.** Transformer (Media3) pour l'export : il compose des effets sur une vidéo source, alors que la carte est un dessin où la vidéo n'est qu'une tuile.

**Conséquences.** Le fond vidéo choisi ne bouge pas dans l'aperçu, il boucle, muet, dans le fichier. Un GIF n'a pas de son : une carte qui n'a qu'un son n'offre que l'image et la vidéo.

**Preuve.** `CardMotionTest`, `CardGifEncoderTest`, `CardNamingTest`, `CardSoundTest`, `CardLinkSourceTest`, `CardExportStateTest`, `CommentCardReadingTest`, `ImagerDoorSourceGuardTest`. L'encodeur MP4 n'est prouvé que sur un appareil.

## ADR-053 — La vidéo de l'autre dans la vignette d'appel est une `TextureView`, posée sur son avatar (2026-12-24, #24402, jumelle iOS `CallParticipantLayers`)

**Contexte.** Décroché en vidéo depuis la bannière, la vignette part du cadre de la carte, sous le verre de celle-ci. Une
`SurfaceView` posée au-dessus de la fenêtre (`setZOrderMediaOverlay`) ne suit ni les coins ni la taille d'une forme en
mouvement, passe au-dessus du verre et montre un rectangle noir avant la première image.

**Décision.** La vignette et le bandeau tiré montrent l'autre par `CallVignettePeerVideo` (la `TextureView` du cadre en
direct, 30 images par seconde), et l'avatar reste composé dessous. Ma propre vidéo reste une surface : elle est cachée
tant que la forme arrive. En audio, aucun relais : le bandeau paraît comme avant, comme sur iOS.

## ADR-054 — 👀 « quelqu'un épie cette conversation » : un signal à côté de « est dans la conversation », jamais un second (2026-12-24, #26259, parent #26255)

**Décision.**
- **Deux lois pures, deux classes socket.** `PeekingLedger` dit qui épie, `PeekingReporterLaw` dit quoi annoncer (`:core:model`) ; `ConversationPeekingBinding` et `ConversationPeekingReporter` ne font que brancher. « Est dans la conversation » l'emporte dans le registre, quel que soit l'ordre d'arrivée.
- **Un aperçu ne marque rien lu.** Écrire depuis la bannière tirée, c'est entrer : `ConversationPeekEntry` arrête l'épiage, annonce le regard et marque lu. Une conversation verrouillée, dont l'aperçu ne montre rien, n'annonce rien.
- **La liste lit 👀 dans les signaux de ligne** ; les autres surfaces par `rememberConversationPeekers(id)`, au plus bas niveau. Un renouvellement ne change pas la valeur : aucune ligne ne se redessine.
- **L'emoji se pose par `conversationPeekSlot` ou `ConversationPeekOverlay`** : l'hôte n'écrit ni taille ni position, `AvatarBadgeLayout.peek` les donne.
- **Les écouteurs se reposent à chaque session** : `SocketManager.disconnect` oublie ceux qui y sont inscrits.

**Écarté.** Un `LocalConversationPeekers` lu par `MeeshyAvatar` lui-même : l'atome ne sait pas si l'avatar est celui d'une conversation ou d'une personne, et 👀 serait apparu sur des profils.

**Preuve.** `ConversationPeekingTest`, `PeekingReporterLawTest`, `SocketEventsPeekingTest`, `AvatarBadgeLayoutTest` (`:core:model`) ; `ConversationPeekingBindingTest`, `ConversationPeekingReporterTest`, `ConversationPeekEntryTest` (`:sdk-core`) ; `ConversationPeekSurfacesTest` (`:sdk-ui`) ; `ConversationRowRecompositionTest`, `ConversationPeekViewModelTest` (`:feature:conversations`).

## ADR-055 — Toucher 👀 dit qui épie ; l'historique d'une conversation privée vit dans la mémoire du téléphone (2026-12-24, #26295, suite d'ADR-054)

**Décision.**
- **Le journal est dérivé, jamais reçu.** `PeekingJournal` compare ce que l'écran montrait avant et après chaque événement, à l'horloge du téléphone : un renouvellement ne change rien, donc n'écrit rien. Il tient en mémoire (50 épiages par conversation, 200 conversations) ; ni disque, ni réseau, ni champ de contrat.
- **`SessionEnded` devient deux événements.** `LinkLost` (notre socket coupe) ferme les épiages et laisse la même ligne se rouvrir si la personne revient dans les 45 s ; `AccountLeft` (déconnexion, changement de compte) efface tout.
- **👀 est un bouton là où l'hôte le demande** (`onTap` de `AvatarPeekBadge` et `ConversationPeekOverlay`) : la liste et l'en-tête. Ailleurs il reste un signe, sans zone ni geste.
- **48 dp centrés sur 👀, partagés avec le visage au plus proche des deux centres.** Sur un avatar de 44 dp, cette zone couvre le centre du visage ; la donner entière à 👀 volerait le profil. Le doigt posé n'est pas consommé : l'appui long et le balayage restent à l'avatar et à la ligne.
- **La feuille vit au niveau de l'écran** (`ConversationListDialog.Peekers`, `ChatHeaderHost`) : une ligne qui remonte dans la liste, ou un en-tête qui se replie, ne la ferme pas.

**Écarté.** Un historique servi par la passerelle (il deviendrait une trace de surveillance) ; un `combinedClickable` sur 👀, qui consomme le doigt posé et retire l'appui long à l'avatar.

**Preuve.** `PeekingJournalTest`, `ConversationPeekSubjectTest`, `ConversationPeekingTest`, `AvatarBadgeLayoutTest` (`:core:model`) ; `ConversationPeekingBindingTest` (`:sdk-core`) ; `ConversationPeekersSheetTest` (`:sdk-ui`) ; `ChatHeaderPeekTest`, `ChatHeaderAvatarDoorTest` (`:feature:chat`) ; `ConversationRowAvatarTest`, `ConversationListDialogsTest` (`:feature:conversations`).

---

## Une décision, un fichier (#7711)

- [Aucun hôte ne rogne un badge poussé hors d'un contour (2026-12-30, #20532)](decisions/2026-12-30-aucun-hote-ne-rogne-un-badge-pousse-hors-d-un-contour-20532.md)
- [Un chat protégé ne se nomme plus hors de lui (2026-12-30, #26800, #26785)](decisions/2026-12-30-un-chat-protege-ne-se-nomme-plus-hors-de-lui-26800.md)
- [Les codes des chats suivent l'appareil, pas le compte ouvert (2026-12-30, #20761)](decisions/2026-12-30-les-codes-des-chats-suivent-l-appareil-pas-le-compte-ouvert-20761.md)
- [Un chat rangé dans le Kernel est à qui l'a rangé (2026-12-30, #20761)](decisions/2026-12-30-un-chat-range-dans-le-kernel-est-a-qui-l-a-range-20761.md)
- [Chaque compte a ses codes de chats, et ne partage rien (2026-12-31, #20764)](decisions/2026-12-31-chaque-compte-a-ses-codes-de-chats-20764.md)
- [Un code faux fait attendre, et aucun code ne se garde plus en hachage nu (2026-12-30, #15076)](decisions/2026-12-30-un-code-faux-fait-attendre-et-ne-se-garde-plus-en-hachage-nu-15076.md)
- [Ranger un chat dans le Kernel demande d'abord son code (2026-12-30, #26897)](decisions/2026-12-30-ranger-un-chat-dans-le-kernel-demande-son-code-26897.md)
- [Une réinstallation redemande la connexion si le téléphone portait des codes de chats (2026-12-30, #26891)](decisions/2026-12-30-une-reinstallation-redemande-la-connexion-si-le-telephone-portait-des-codes-26891.md)
- [Un Keystore qui ne répond pas ne fait pas perdre les codes des chats (2026-12-30, #26785)](decisions/2026-12-30-un-keystore-qui-ne-repond-pas-ne-fait-pas-perdre-les-codes-des-chats-26785.md)
- [Aucune déconnexion ne lève les codes des chats (2026-12-30, #26829)](decisions/2026-12-30-aucune-deconnexion-ne-leve-les-codes-des-chats-26829.md)
- [Les réponses suggérées ont leur interrupteur, dans un bloc « Messages » des Réglages, et la conversation ouverte le lit en direct (2026-12-28, #22911)](decisions/2026-12-28-les-reponses-suggerees-ont-leur-interrupteur-dans-un-bloc-messages-22911.md)
- [Le refus d'appel par message vers une directe chiffrée part SCELLÉ ; ce qui ne se scelle pas se garde sur l'appareil (2026-12-24, #22297)](decisions/2026-12-24-le-refus-d-appel-vers-une-directe-chiffree-part-scelle-22297.md)
- [Les messages, le fil et les commentaires se lisent sans les gens déjà connus (2026-12-28, #26651)](decisions/2026-12-28-les-messages-le-fil-et-les-commentaires-se-lisent-sans-les-gens-deja-connus-26651.md)
- [Les images hors du fil se chargent à leur taille, l'appareil d'abord (2026-12-28, #26656)](decisions/2026-12-28-les-images-hors-du-fil-se-chargent-a-leur-taille-26656.md)
- [Un seul fait d'une conversation se lit sans sa fiche (2026-12-28, #26658)](decisions/2026-12-28-un-seul-fait-d-une-conversation-se-lit-sans-sa-fiche-26658.md)
- [Rouvrir une publication ne la relit pas pendant cinq minutes (2026-12-28, #26655)](decisions/2026-12-28-rouvrir-une-publication-ne-la-relit-pas-pendant-cinq-minutes-26655.md)
- [Le plateau des stories se relit en entier à intervalle borné (2026-12-28, #26655)](decisions/2026-12-28-le-plateau-des-stories-se-relit-en-entier-a-intervalle-borne-26655.md)
- [Le jeton se renouvelle avant la mise en file, jamais dans le fil d'un appel (2026-12-28, #26657)](decisions/2026-12-28-le-jeton-se-renouvelle-avant-la-mise-en-file-26657.md)
- [Une traduction freinée n'est pas un échec (2026-12-28, #26658)](decisions/2026-12-28-une-traduction-freinee-n-est-pas-un-echec-26658.md)
- [Ce que plusieurs écrans demandent ensemble se lit une fois (2026-12-27, #26644, #26646, #26652, #26653, #26654, #26655, #26656, #26659, #26661)](decisions/2026-12-27-ce-que-plusieurs-ecrans-demandent-ensemble-se-lit-une-fois-26644.md)
- [La socket s'ouvre en WebSocket, et le long-polling est un repli (2026-12-28, #26648)](decisions/2026-12-28-la-socket-s-ouvre-en-websocket-et-le-long-polling-est-un-repli-26648.md)
- [Ouvrir l'app et une conversation ne redemande que ce qui a bougé (2026-12-27, #26647, #26648, #26649, #26651, #26657, #26660)](decisions/2026-12-27-ouvrir-l-app-et-une-conversation-ne-redemande-que-ce-qui-a-bouge-26651.md)
- [L'écran de l'agent Meeshy tient la dernière intention, et finit ses gestes même fermé (2026-12-26, #24284, #24282)](decisions/2026-12-26-l-ecran-de-l-agent-meeshy-tient-la-derniere-intention-et-finit-ses-gestes-24284.md)
- [« Ajouter au Kernel » lit un média de l'appareil par plages ; un média du réseau, du cache ou d'une autre app reste borné par la mémoire (2026-12-25, #24620)](decisions/2026-12-25-un-media-du-reseau-se-garde-borne-par-la-memoire-celui-de-l-appareil-par-plages-24620.md)
- [Les gestes d'un média tiennent dans une seule table (2026-12-26, #25206)](decisions/2026-12-26-les-gestes-d-un-media-tiennent-dans-une-seule-table-25206.md)
- [La rangée plate d'Android applique #25144 : une loi de suite, un rythme par densité, un liseré, des grilles aux ratios (2026-12-26, #26600)](decisions/2026-12-26-la-rangee-plate-d-android-suit-25144-une-loi-de-suite-un-rythme-par-densite-un-lisere-des-grilles-aux-ratios-26600.md)
- [Les fiches de la carte posent leurs boutons par le kit : K32 dense en rangée, ⋯ en disque K02 (2026-12-26, #26590)](decisions/2026-12-26-les-fiches-de-la-carte-posent-leurs-boutons-par-le-kit-26590.md)
- [Un genre gardé à part a sa clé dans l'anneau du Kernel, et son propre code (2026-12-30, #26896)](decisions/2026-12-30-un-genre-garde-a-part-a-sa-cle-dans-l-anneau-et-son-code-26896.md)
