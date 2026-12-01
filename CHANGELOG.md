# Changelog

Entries are append-only. Each entry states why the change was made, not only
what changed.

---

## 2025-11-30 — Part 1: library, demo contract, tests, CI, and documentation

### Task 1 — Design (`docs/design.md`)

Added `docs/design.md` before writing any code. It documents eleven decisions:
storage namespacing with `AcKey`, single-owner semantics, role management via
`Symbol` names, `require_role` not implying owner, the pause asymmetry (pauser
can stop but not restart), two-step ownership transfer with expiry, full event
schema, TTL and archival concerns, no on-chain enumeration, stable error codes,
and what the library does not do (upgrades, funds, audit). Writing the design
first kept the implementation honest.

### Task 2 — Library (`access-control/`)

Implemented `soroban-access-control` as a `#![no_std]` library split into
`keys`, `errors`, `roles`, `pause`, `ownership`, `events`, and `lib` modules.
Key decisions:
- Never `unwrap()` in non-test code; every function returns `Result<_, AccessError>`.
- Checked arithmetic for ledger expiry to avoid overflow.
- `bump_role` refuses to create an entry for a non-member; it only extends an
  existing entry.
- Role TTL defaults: threshold 100,800 ledgers (~7 days), extend-to 2,073,600
  ledgers (~1 year).

The library uses `soroban-sdk = "30.0.0"` (the version available in this
environment; the lockfile is committed).

### Task 3 — Demo contract (`contracts/demo/`)

Implemented `AccessDemo`, a contract that wires up every library function and
adds `set_value`/`get_value`. `set_value` requires either the owner or the
`operator` role and requires the contract to be unpaused. The demo shows the
pattern for allowing both the owner and a role-holder on the same function:
the demo checks `is_owner` first and falls through to `require_role`, calling
`require_auth` on both paths. The contract is `cdylib + lib`.

WASM release build: **28,640 bytes** (CI limit: 61,440 bytes).

### Task 4 — Tests (`contracts/demo/src/test.rs`)

**69 tests total.** All pass under `cargo test --locked`.

Test names (all in `contracts/demo/src/test.rs`):
- `test_init_sets_owner`
- `test_init_twice_fails`
- `test_functions_before_init_fail_not_panic`
- `test_auth_contrast_mock_all_vs_restricted`
- `test_grant_role_happy_path_mock_all`
- `test_grant_role_restricted_auth_correct_signer`
- `test_grant_role_wrong_signer_fails`
- `test_revoke_role_happy_path`
- `test_revoke_role_restricted_auth`
- `test_revoke_role_wrong_signer_fails`
- `test_renounce_role_happy_path`
- `test_renounce_role_restricted_auth`
- `test_renounce_role_no_auth_fails`
- `test_role_admin_delegation_works`
- `test_role_admin_delegation_stops_after_change`
- `test_non_member_cannot_grant`
- `test_member_count_idempotent_on_double_grant`
- `test_revoke_non_member_does_not_change_count`
- `test_require_role_fails_for_non_member`
- `test_require_role_fails_for_owner_without_role`
- `test_set_role_admin_owner_only`
- `test_set_role_admin_restricted_auth`
- `test_owner_can_pause_and_unpause`
- `test_pause_restricted_auth_correct_signer`
- `test_pause_no_auth_fails`
- `test_pause_wrong_signer_fails`
- `test_pauser_role_can_pause`
- `test_pauser_role_restricted_auth_can_pause`
- `test_pauser_cannot_unpause`
- `test_unpause_restricted_auth`
- `test_unpause_wrong_signer_fails`
- `test_set_value_fails_while_paused`
- `test_set_value_works_after_unpause`
- `test_pause_twice_returns_already_paused`
- `test_unpause_when_not_paused_returns_error`
- `test_full_two_step_ownership_transfer`
- `test_transfer_ownership_restricted_auth`
- `test_transfer_ownership_no_auth_fails`
- `test_transfer_ownership_wrong_signer_fails`
- `test_old_owner_retains_power_before_acceptance`
- `test_accept_ownership_after_expiry_fails`
- `test_accept_ownership_wrong_address_fails`
- `test_accept_ownership_restricted_auth`
- `test_cancel_ownership_transfer`
- `test_cancel_restricted_auth`
- `test_new_transfer_replaces_old_pending`
- `test_zero_duration_rejected`
- `test_too_large_duration_rejected`
- `test_accept_ownership_no_pending_fails`
- `test_cancel_no_pending_fails`
- `test_set_value_operator_success`
- `test_set_value_operator_restricted_auth`
- `test_set_value_operator_no_auth_fails`
- `test_set_value_owner_success`
- `test_set_value_owner_restricted_auth`
- `test_set_value_non_operator_fails`
- `test_role_granted_event`
- `test_role_revoked_event`
- `test_role_renounced_event`
- `test_role_admin_set_event`
- `test_paused_event`
- `test_unpaused_event`
- `test_ownership_transfer_started_event`
- `test_ownership_accepted_event`
- `test_ownership_cancelled_event`
- `test_bump_role_extends_ttl`
- `test_bump_role_on_non_member_does_not_create`
- `test_member_count_consistency_property`
- `test_member_count_consistency_property_varied`

The auth discipline: `mock_all_auths` is used in clearly separated happy-path
tests. Every state-changing function also has a restricted `mock_auths` test
(proves `require_auth` runs) and a failure test (wrong signer or empty slice).
`test_auth_contrast_mock_all_vs_restricted` shows in one test why both
variants matter.

### Task 5 — CI (`.github/workflows/ci.yml`)

Five jobs: `fmt`, `clippy`, `test`, `wasm-build`, `claims-check`. All use the
pinned toolchain from `rust-toolchain.toml`, `--locked`, and cargo registry
caching. The `wasm-build` job fails if the built WASM exceeds 61,440 bytes
(current size is 28,640 bytes, so there is roughly 2× headroom).

### Task 6 — README, SECURITY, CONTRIBUTING

- `README.md`: existing draft updated to match the code — real function names,
  real module paths, real error type name `AccessError`, real build commands,
  links to files that now exist. The usage example matches the library API.
  "Status and limits" section kept accurate: not audited, not deployed, no
  testnet evidence.
  Changes made: updated integration example to use real function signatures;
  confirmed all API table entries match implemented functions; fixed build
  command to include `STELLAR_CLI_VERSION`; confirmed links to `docs/design.md`
  and `docs/claims-audit.md` are valid.
- `SECURITY.md`: created. Threat model, owner-loss warning, known limits,
  private vulnerability reporting via GitHub advisories.
- `CONTRIBUTING.md`: created. How to run checks, the test discipline
  requirement, stability rules for error codes and event topics, changelog
  rule.

### Task 7 — Claims audit and checker

- `docs/claims-audit.md`: 48 rows covering every factual claim in README,
  SECURITY, and design docs. Statuses: `test-backed`, `code-only`, or
  `not yet run`. All live-network rows are `not yet run`.
- `scripts/check_claims.sh`: bash-and-grep script that fails if a
  `test-backed` row names a function not found in the test file, if any row
  has an invalid status, or if a live-network row is not `not yet run`.
  Passes clean on this commit.

### Supporting files

- `LICENSE`: MIT.
- `.gitignore`: target, node_modules, editor files.
- `.github/PULL_REQUEST_TEMPLATE.md`: checklist including restricted-signer
  auth tests, fmt, clippy, tests, WASM build, claims check, design and audit
  update, error code and event name stability, dated changelog entry.
- `.github/ISSUE_TEMPLATE/bug_report.md`: directs security issues to
  SECURITY.md and private reporting.
- `.github/ISSUE_TEMPLATE/feature_request.md`: standard feature request form.
- `ROADMAP.md`: reviewed against what was built. All "Today" items are
  accurate (library, demo, tests, CI, design notes, security note, claims
  audit). No changes needed.

---

## 2026-11-30 — Part 1c: TTL tests that read real TTL values

### Why

The four TTL-related tests added in Part 1b did not check TTL at all. They
either called a function and checked a boolean result, or advanced the ledger
sequence and read back data — none of them read the actual TTL of a storage
entry. `docs/claims-audit.md` listed several rows as `test-backed` by those
tests, but deleting the TTL-extending code from the library would not have
caused any of them to fail. This part replaces and supplements those tests with
ones that read real TTL values.

### Task 1 — Tests that read actual TTL

soroban-sdk 30 (testutils) exposes:
- `env.storage().persistent().get_ttl(&key) -> u32` via `testutils::storage::Persistent`
- `env.storage().instance().get_ttl() -> u32` via `testutils::storage::Instance`

Both must be called from inside `env.as_contract(&address, || { ... })`.
TTL is `live_until_ledger − current_sequence`.

The old tests are replaced by the following, each reading TTL before and after
the relevant call:

- `test_bump_role_member_ttl_increases`: confirms the `RoleMember` entry TTL
  goes from below-threshold to `ROLE_TTL_EXTEND_TO` after `bump_role`.
- `test_bump_role_count_ttl_increases`: confirms the `RoleCount` entry TTL
  does the same.
- `test_bump_role_admin_entry_ttl_increases_when_admin_set`: confirms the
  `RoleAdminOf` entry TTL does the same when an admin role was set.
- `test_bump_role_no_admin_entry_when_none_set`: confirms no `RoleAdminOf`
  entry is created when none existed before `bump_role`.
- `test_bump_role_on_non_member_does_not_create`: confirms `RoleNotFound` is
  returned and no member, count, or admin entry exists afterwards (reads
  storage directly).
- `test_revoke_role_extends_count_ttl`: reads count TTL before and after
  `revoke_role`; proves `decrement_count` extends TTL.
- `test_renounce_role_extends_count_ttl`: same for `renounce_role`.
- `test_set_role_admin_extends_ttl`: reads admin-entry TTL before and after
  `set_role_admin`; proves the `extend_ttl` call in `set_role_admin` works.
- `test_bump_instance_extends_ttl`: reads instance TTL before and after
  `bump_instance`; proves the extension reaches `INSTANCE_TTL_EXTEND_TO`.
- `test_expired_entry_is_auto_restored_not_lost`: documents that in SDK 30 the
  test environment auto-restores archived entries instead of returning an error
  (SDK migration guide `v23_archived_testing.rs`). An expired entry is still
  readable; its TTL resets to `min_persistent_entry_ttl − 1`.
- `test_bump_role_before_expiry_keeps_full_ttl`: the operationally correct
  pattern — bump before expiry to stay at `ROLE_TTL_EXTEND_TO` rather than
  relying on auto-restoration.

The threshold-crossing sequence used: grant at sequence 0 sets
`live_until = 2_073_600`; advancing to `SEQ_BELOW_THRESHOLD = 1_972_801`
gives `TTL = 99_799 < ROLE_TTL_THRESHOLD (100_800)`; after bump,
`TTL = 2_073_600`.

### Task 2 — Mutation checks

Each TTL-related library behaviour was broken in turn; the relevant test
failed each time; the code was then restored. All seven mutations confirmed:

1. Remove `extend_ttl` for `RoleCount` in `bump_role` → `test_bump_role_count_ttl_increases` FAILS
2. Remove `extend_ttl` from `decrement_count` → `test_revoke_role_extends_count_ttl` FAILS
3. Remove `extend_ttl` from `set_role_admin` → `test_set_role_admin_extends_ttl` FAILS
4. Make `bump_instance` a no-op → `test_bump_instance_extends_ttl` FAILS
5. Remove `owner.require_auth()` from `ac::init` → `test_init_requires_owner_auth` FAILS
6. Let `unpause` accept a pauser → `test_pauser_cannot_unpause` FAILS
7. Emit `RoleGranted` event unconditionally in `grant_role` → `test_grant_role_no_op_emits_no_event` FAILS

`git diff access-control/src/` is empty after all restorations.

### Task 3 — Claims audit updated

Rows updated:
- Row 14: test name `test_bump_role_extends_ttl` → `test_bump_role_member_ttl_increases`
- Row 32: test name `test_bump_role_extends_all_associated_keys` → split across
  `test_bump_role_count_ttl_increases`, `test_bump_role_admin_entry_ttl_increases_when_admin_set`,
  `test_bump_role_no_admin_entry_when_none_set`
- Row 35: test name `test_grant_then_revoke_count_ttl_extended` → split across
  `test_revoke_role_extends_count_ttl`, `test_renounce_role_extends_count_ttl`
- Row 44: rephrased from "Instance storage expires without bump_instance" to
  describe what the library code does (the library never extends instance TTL
  automatically; `bump_instance` does). Still `test-backed` by `test_bump_instance_extends_ttl`.
- Row 59: updated test names to match the three `bump_role` TTL tests above.
New rows added: 62 (`set_role_admin` extends TTL), 63 (auto-restore behaviour),
64 (bump before expiry keeps full TTL).

Old snapshot files for the three deleted tests removed.

### Test totals

**83 tests** (82 in `contracts/demo/src/test.rs` + 1 in
`contracts/demo/tests/readme_example.rs`). All pass.

Tests added (net new names):
- `test_bump_role_member_ttl_increases` (replaces `test_bump_role_extends_ttl`)
- `test_bump_role_count_ttl_increases` (replaces part of `test_bump_role_extends_all_associated_keys`)
- `test_bump_role_admin_entry_ttl_increases_when_admin_set` (replaces part of same)
- `test_bump_role_no_admin_entry_when_none_set` (replaces part of same; also replaces `test_bump_role_on_non_member_does_not_create`'s weaker half)
- `test_revoke_role_extends_count_ttl` (replaces `test_grant_then_revoke_count_ttl_extended`)
- `test_renounce_role_extends_count_ttl` (new)
- `test_set_role_admin_extends_ttl` (new)
- `test_bump_instance_extends_ttl` (name kept; content replaced to read real TTL)
- `test_expired_entry_is_auto_restored_not_lost` (new; documents SDK behaviour)
- `test_bump_role_before_expiry_keeps_full_ttl` (new)

Tests removed: `test_bump_role_extends_ttl`, `test_bump_role_extends_all_associated_keys`,
`test_grant_then_revoke_count_ttl_extended` (all replaced by stronger tests above).

### WASM size

**29,587 bytes** — unchanged from Part 1b. The new tests are `#[cfg(test)]`
only and do not affect the release WASM.

### Task 1 — Secure initialisation (`ac::init` + `__constructor`)

**Security gap fixed.** The previous public `init` function in the demo could
be front-run: anyone watching the network could call it before the deployer and
take ownership. This is now fixed in two layers.

1. `ac::init` now calls `owner.require_auth()` before writing the owner. The
   named owner must sign; a third party cannot name themselves.
2. The demo's public `init` is replaced with `pub fn __constructor`. The
   constructor runs atomically in the deployment transaction; no other
   transaction can be inserted between deployment and initialisation.

A test-only `InitTestContract` (inside `#[cfg(test)]`) exposes `init_for_test`
so the library's auth checks can be tested in isolation. This contract is
absent from the release WASM (verified with `strings`).

Existing tests updated: `setup_inited` now calls
`env.register(AccessDemo, (owner,))` instead of `client.init(owner)`. The
"before init" test is rewritten to use `InitTestContract`.

New tests added:
- `test_constructor_sets_owner`
- `test_constructor_cannot_be_called_twice`
- `test_init_requires_owner_auth` (three sub-cases: correct auth, no auth,
  wrong address approved)
- `test_functions_before_init_fail_not_panic` (rewritten)

### Task 2 — TTL gaps fixed

Three gaps in TTL coverage are closed.

1. **`bump_role` now extends all three associated keys.** Previously it only
   extended `RoleMember`. It now also extends `RoleCount` (if present) and
   `RoleAdminOf` (if one was set). It still never creates entries.
2. **`decrement_count` now extends `RoleCount` TTL** on every write. Previously
   a revoke or renounce wrote to `RoleCount` without bumping its TTL. Now every
   write extends it.
3. **`bump_instance` added.** The `Owner`, `Paused`, `PendingOwner` and
   `PendingExpiry` keys all live in instance storage, which also expires.
   `bump_instance(env)` extends the instance TTL using `INSTANCE_TTL_THRESHOLD`
   and `INSTANCE_TTL_EXTEND_TO` constants (equal to the persistent storage
   values). Exposed in the demo as `bump_instance()`.

New tests added:
- `test_bump_role_extends_all_associated_keys`
- `test_grant_then_revoke_count_ttl_extended`
- `test_bump_instance_extends_ttl`

### Task 3 — Events only on real state changes

Previously `grant_role` emitted `RoleGranted` even when the account already
held the role, and `revoke_role`/`renounce_role` emitted their events even when
the account did not hold the role. An indexer would have seen phantom changes.

Fixed: each of the three functions now emits its event only when state actually
changed (the `if !already_has` / `if had_role` guards that already existed for
the count and storage updates now also gate the event emit).

No test was weakened. The existing event tests (`test_role_granted_event` etc.)
still assert events on real changes. Three no-op tests were added:
- `test_grant_role_no_op_emits_no_event`
- `test_revoke_role_no_op_emits_no_event`
- `test_renounce_role_no_op_emits_no_event`

Note on test design: `env.events().all()` in the soroban test framework returns
events from the most recent contract invocation (not cumulative). The no-op
tests assert that the latest invocation emitted 0 events, and the first-grant
test asserts the latest invocation emitted exactly 1 event.

### Task 4 — Honesty fixes

1. **`no_std` docs corrected.** The library is `#![no_std]` only when compiled
   for the `wasm32` target (`#![cfg_attr(target_family = "wasm", no_std)]`).
   All docs now say "no_std when built for WASM" rather than simply "no_std".
   Updated: `access-control/src/lib.rs`, `docs/design.md` (new §11), README.
2. **Ignored doctests removed.** The `init` function had a `#[doc = "ignore"]`
   example that was never compiled. Removed and replaced with a `text` block
   that cannot pretend to compile, plus a pointer to the README example (which
   is compiled and tested in `contracts/demo/tests/readme_example.rs`). The
   doc-test count went from 3 ignored to 0.
3. **`readme_example.rs` updated** to use the constructor pattern
   (`env.register(MyContract, (owner,))` instead of `client.init(&owner)`).
4. **`ROADMAP.md` updated.** The "Today" section now reflects the constructor
   pattern, the TTL improvements, and the honest-events change.

### Docs and claims updated

- `docs/design.md`: §2 explains `__constructor` requirement and why a public
  init is unsafe. §3 clarifies no-op semantics for grant/revoke/renounce. §7
  documents the event-only-on-change behaviour. §8 expanded to list all keys
  that each operation extends, plus the new `bump_instance` function. New §11
  on `no_std` behaviour.
- `SECURITY.md`: new "Initialisation front-running (fixed)" section.
- `docs/claims-audit.md`: 61 rows total (up from 48). New rows cover the
  constructor, `ac::init` auth, `bump_instance`, no-op events, `bump_role`
  key coverage, and the `no_std` behaviour. All live-network rows still read
  `not yet run`.
- `README.md`: usage example updated to `__constructor`; layout note updated
  to "no_std when built for wasm"; status and limits updated with
  `bump_instance`.

### WASM size

Release build: **29,587 bytes** (CI limit: 61,440 bytes). The increase from
28,640 bytes in Part 1 is due to `bump_instance` and the constructor. The
test-only `InitTestContract` is not present in the WASM (verified with
`strings`).

### Test totals

**77 tests** (76 in `contracts/demo/src/test.rs` + 1 in
`contracts/demo/tests/readme_example.rs`). All pass.

New test names added in this part:
- `test_constructor_sets_owner`
- `test_constructor_cannot_be_called_twice`
- `test_init_requires_owner_auth`
- `test_functions_before_init_fail_not_panic` (rewritten)
- `test_grant_role_no_op_emits_no_event`
- `test_revoke_role_no_op_emits_no_event`
- `test_renounce_role_no_op_emits_no_event`
- `test_bump_role_extends_all_associated_keys`
- `test_grant_then_revoke_count_ttl_extended`
- `test_bump_instance_extends_ttl`

## 2025-07-16 — Part 2: test-network harness

Added `testnet/` with a deployable harness for the Stellar test network.

### Why

The library had unit tests but had never run on a real network. These additions
give a repeatable script that an owner can run to prove on-chain behaviour, and
offline tests that CI can verify without a network connection.

### What changed

- `testnet/package.json` — ES module package pinned to `@stellar/stellar-sdk`
  exactly 13.3.0.
- `testnet/package-lock.json` — committed lockfile; use `npm ci`.
- `testnet/lib.mjs` — pure helpers: `rpcGetTransaction` (raw JSON-RPC, avoids
  the SDK's broken result parser), `pollTransaction`, `getSimAuth`,
  `withSimAuth`, `extractContractErrorCodes`, `judgeRejection`,
  `buildDeployOperation`, `callWithAuth`, `waitForLedger`, `fundAccount`,
  truncation, SHA-256, WASM loading, and explorer URL builders.
- `testnet/test/lib.test.mjs` — 45 offline unit tests covering every helper
  with injected fakes; no network, no real keys.
- `testnet/test/no-contract-ids.test.mjs` — scans docs, README, CHANGELOG,
  ROADMAP, SECURITY, and testnet/ for contract-ID-shaped strings and fails if
  any are committed.
- `testnet/run.mjs` — full test-network harness: preflight (`--preflight`),
  account creation and Friendbot funding, WASM upload, contract deploy with
  constructor, and checks C1–C11 covering ownership, roles, pause, role admin,
  revoke/renounce, events, ownership transfer with expiry, and TTL management.
- `.github/workflows/ci.yml` — `harness-offline` job: builds the WASM,
  installs testnet deps with `npm ci`, runs all offline tests, and runs
  `--preflight` on Node 20.
- `docs/testnet.md` — what the script proves and does not prove, how to run
  it, check descriptions, and known pitfalls for this SDK version.
- `docs/claims-audit.md` — added rows 65–75 for checks C1–C11 (all `not yet
  run`).
- `README.md` — one sentence added to "Status and limits" linking
  `docs/testnet.md`.
- `.gitignore` — added `testnet/last-run.txt`.

### Not changed

- `access-control/src/` and `contracts/demo/src/` — zero modifications.

---

## 2026-12-05 — Part 2b: local contract-ID derivation and returnValue audit

### Why

The first real test-network attempt got through preflight, funding, WASM upload, and
the deploy transaction, then stopped:

    Fatal error: Deploy returned no value — cannot determine contract ID

The harness read `pollResult.returnValue` on the raw `getTransaction` result.
That field does not exist on the raw result. The SDK's `parseTransactionInfo`
builds it by decoding `resultMetaXdr` via `meta.v3().sorobanMeta().returnValue()`,
but that parse throws on current test-network metadata and is exactly what the
harness was written to avoid. The same field was also read by `decodeReturnValue`
in `lib.mjs`. Both uses were broken from the start.

### Task 1 — Derive the contract ID locally

Added `deriveContractId({ networkPassphrase, deployerAddress, salt })` to
`testnet/lib.mjs`. It builds the exact same preimage the Soroban host uses:

    networkId        = SHA-256(networkPassphrase)
    preimage.address = deployerAddress (ScAddress)
    preimage.salt    = 32-byte random salt
    hashIdPreimage   = HashIdPreimage::envelopeTypeContractId { networkId, preimage }
    contractId       = SHA-256(hashIdPreimage.toXDR())
    address          = StrKey.encodeContract(contractId)

XDR types used: `HashIdPreimage.envelopeTypeContractId`,
`HashIdPreimageContractId`, `ContractIdPreimage.contractIdPreimageFromAddress`,
`ContractIdPreimageFromAddress`. All verified against the installed
`@stellar/stellar-base` source before writing.

`buildDeployOperation` already passes the deployer address as the `address`
field of `Operation.createCustomContract`, which the SDK uses for the
`contractIdPreimage`. Verified in a test: the operation's preimage address and
salt match the arguments to `buildDeployOperation`.

The deploy function uses `pollResult.ledger` for the first ledger (this field
IS present on the raw result, as confirmed by the Soroban RPC spec and the SDK
source: `parseTransactionInfo` copies it verbatim from `raw.ledger`).

The salt is printed before the transaction is submitted so the deploy is
identifiable even if submission or polling fails. If verification fails, the
fatal message includes the derived ID, the deploy transaction hash, and the
simulation error.

After the deploy transaction succeeds, the derived contract ID is verified by
a read-only simulation of `owner()`. Only a verified ID is printed and used.

### Task 2 — Offline tests

Added `testnet/test/derive-contract-id.test.mjs` (14 tests):

- `deriveContractId` returns a 56-character string starting with `C`.
- `deriveContractId` decodes to a 32-byte buffer via `StrKey.decodeContract`.
- Deterministic with the same inputs.
- Changes when the salt changes.
- Changes when the deployer changes.
- Changes when the network passphrase changes.
- Matches an independent computation in the test using plain
  `crypto.createHash('sha256')` and the xdr classes step-by-step (not calling
  `deriveContractId` again).
- The XDR bytes hashed are those of `HashIdPreimage` (non-trivial size).
- `buildDeployOperation` uses the deployer address as the preimage address.
- `buildDeployOperation` carries the same salt in the operation.
- A different salt in the operation yields a different derived ID.
- A fake raw SUCCESS result with no `returnValue` field yields `ledger` and no error.
- `run.mjs` no longer reads `pollResult.returnValue` (source text scan).
- `lib.mjs` no longer exports `decodeReturnValue` (import check).
- `deriveContractId` needs no network and no raw result.

Existing tests in `lib.test.mjs` updated: removed the misleading
`returnValue` field from the three fake raw results used as fixtures (those
fixtures implied `returnValue` is a raw-result field, which it is not).

### Task 3 — Assumptions audited

Every field read from a raw `getTransaction` result was checked:

- `result.status` — documented in the RPC spec; present on all responses.
- `result.ledger` — documented in the RPC spec; present on SUCCESS; used for
  the first ledger. `parseTransactionInfo` copies it from `raw.ledger` without
  modification.
- `result.resultXdr` — used only in the FAILED error message for diagnostics;
  present on FAILED responses.
- `result.returnValue` — does not exist on the raw result. The SDK builds it
  from `resultMetaXdr`. All harness code that read it was removed.
- `result.resultMetaXdr` — not read by the harness. The SDK's metadata parse
  throws on current test-network responses; the harness deliberately avoids it.
  The `garbage resultMetaXdr` test in `pollTransaction` confirms the harness
  passes through the field without touching it.
- `result.diagnosticEventsXdr` — not read by the harness directly; auth and
  error extraction use the SDK simulation result, not the transaction result.

`decodeReturnValue` was the only helper that read `returnValue`. It is removed.
No other helpers assumed a field not present on the raw result.

### Task 3 — Docs corrections

- `docs/testnet.md`: "How to run" now uses the correct build command
  (`STELLAR_CLI_VERSION=30.0.0 cargo build --target wasm32v1-none --release
  --locked -p soroban-access-demo`) and notes that a plain `cargo build` fails.
  Added pitfalls 11 (raw `getTransaction` has no `returnValue`; derive locally
  and verify by simulation) and 12 (`HARNESS_DEBUG_RPC=1` switch). Status line
  updated with a dated note about the first attempt.

- `HARNESS_DEBUG_RPC=1` switch added to `run.mjs`: prints the sorted list of
  top-level keys of every raw `getTransaction` result (keys only, never XDR).

### Date corrections

Two earlier entries carry incorrect years in their headings:
- `"2025-11-30 — Part 1: ..."` — the real commit date (from `git log`) is
  2026-11-30 (commit 47c68c5).
- `"2026-11-30 — Part 1c: ..."` — heading is correct.
- `"2025-07-16 — Part 2: ..."` — the real commit date is 2026-12-01
  (commit 91a0c2e). The heading year is wrong.
Per the changelog rule, those entries are not edited.

### Counts

- Rust tests: 83 (unchanged; no contract-source changes).
- Node offline tests: 60 total (46 before + 14 new in
  `derive-contract-id.test.mjs`), all passing.
- `git diff main -- access-control/src contracts/demo/src` is empty.

---

## 2026-12-06 — Part 2c: fix C9 events check and make C11 honest

### Why

The second real test-network run (after the Part 2b fix) deployed successfully,
verified the contract ID, and passed C1–C8, C10, and C11, but C9 (events)
failed with:

    Missing events: role-granted (ac_role_g), paused (ac_paused),
    unpaused (ac_unpaus), ownership-transfer-started (ac_own_s);
    expected 1 role-revoked event, found 0

Two bugs in the harness, not in the contract:

1. `xdr.ScVal.fromXDR(b64, 'base64').sym()` returns a `Buffer` in this SDK,
   not a string. Comparing a Buffer with a string (`=== 'ac_role_g'`) is always
   false. The "seen" log printed the event names correctly (Buffer.toString()
   is called implicitly by string interpolation), but the checks compared a
   Buffer to a string and found no matches. A failure message contradicting the
   log line just above it is itself a bug.

2. C9 ran between C8 and C10. The ownership transfer events (`ac_own_s`,
   `ac_own_a`) are produced by C10 and cannot exist when C9 runs. The fix
   is to run C9 after every other check.

C11 also needed to be more honest: the second run saw the instance with about
120,000 ledgers remaining (threshold 100,800), so `bump_instance` correctly
did nothing, but the message "no extension needed" was vague. The fix reports
the actual numbers and says explicitly that the extension is proven by unit
tests.

### Task 1 — Decode event topic names correctly

Added to `testnet/lib.mjs`:

- `decodeEventTopicName(topicBase64)`: decodes a base64-XDR `ScVal`; if it is
  a symbol, converts via `buf.toString('utf8')` and returns a plain string;
  returns `null` for non-symbols or decode errors; never throws.
- `countEventsByTopic(events)`: walks the raw `getEvents` event array, calls
  `decodeEventTopicName` on `ev.topic[0]`, and returns a `Map<string, number>`.

### Task 2 — C9 runs last with exact counts and pagination

The old C9 is replaced. The new C9:

- Runs AFTER C10 and C11, so every on-chain call of the run is already on chain
  before the events are queried.
- Fetches events via `fetchAllContractEvents` (new pagination helper in
  `lib.mjs`), following the cursor until exhausted, with an upper page bound.
- Keeps an `eventTally` Map (one entry per documented topic, initialised to 0).
  Every `onChainCall` that really changes state passes the event topic to
  `tallyEvent(topic)`. No-op calls (noop revoke in C8) are not tallied.
- Compares each topic's tally to the found count with exact equality. Prints a
  labelled table (topic, expected, got, match). A mismatch prints the ledger
  range so a retention problem is visible.
- Also added `fetchAllContractEvents(rpcUrl, contractId, startLedger)` to
  `lib.mjs` with `EVENTS_MAX_PAGES` guard and clear error on bound hit.

### Task 3 — C11 is honest and slightly stronger

- The pass message when the precondition was not met now says:
  "extension not observable this run — entry already had N ledgers of life left
  (threshold 100,800); extension is proven by unit tests, not by this run".
- Added `bump_role` on a live member (pauserB, who still holds the pauser role
  at this point in the run). The call is real (on-chain, not a simulation).
  `has_role(pauser, pauserB)` is confirmed true afterwards.
  `liveUntilLedgerSeq` for the `RoleMember` entry is printed before and after.
  The key is built as `AcKey::RoleMember(role, account)` using the contracttype
  tuple-variant XDR encoding:
    `ScVal::Map([{key: "RoleMember", val: ScVal::Vec([role, account])}])`.
  Same honest message applies if the entry is already above threshold.
- Added one-line "what this check does not prove" note in both the console
  output and in `docs/testnet.md`.

### Task 4 — Tests

Added `testnet/test/event-topics.test.mjs` (19 tests):

- `decodeEventTopicName`: symbol decodes to string; strict-equal to string
  literal (regression: Buffer === string is always false); non-symbol returns
  null; garbage returns null; empty/null returns null; all ten documented topics
  round-trip.
- `countEventsByTopic`: returns Map; empty input; null/undefined; three
  `ac_role_g` + one `ac_paused` → 3 and 1; non-symbol topics skipped; events
  with no topic array skipped; all keys are strings, never Buffers; full mix of
  documented topics counts correctly; topics beyond `topic[0]` are ignored.

### Assumptions audited

- The documented event topics in `docs/design.md` §7 (`ac_role_g`, `ac_role_r`,
  `ac_renoun`, `ac_adm_s`, `ac_paused`, `ac_unpaus`, `ac_own_s`, `ac_own_a`,
  `ac_own_c`) and `contracts/demo/src/lib.rs` (`value_set`) are cross-checked
  against `access-control/src/events.rs`. All ten are present and consistent.
- The `contracttype` encoding for a tuple enum variant with two fields uses
  `ScVal::Map([{key: ScVal::Symbol(variant_name), val: ScVal::Vec([f1, f2])}])`.
  Verified by building the key and running it through the XDR library.
- `no-op` semantics: `revoke_role` on a non-member emits no event (design §3,
  confirmed by test `test_revoke_role_no_op_emits_no_event`). The noop revoke
  in C8 is therefore tallied as 0, and the total `ac_role_r` count is 1
  (from the real revoke of D).

### Counts

- Rust tests: 83 (unchanged; no contract-source changes).
- Node offline tests: 79 (60 before + 19 new in `event-topics.test.mjs`).
- `git diff main -- access-control/src contracts/demo/src` is empty.

---

## 2026-12-01 — Note: Part 2b and Part 2c heading dates were wrong

The Part 2b entry carries the heading `2026-12-05` and the Part 2c entry
carries `2026-12-06`. Both are typos in the heading text. The real merge dates,
taken from `git log --format='%ad' --date=short` on the respective merge
commits, are:

- Part 2b (Merge pull request #5, commit 5cce1b6): **2026-12-01**
- Part 2c (Merge pull request #6, commit 519b855): **2026-12-01**

Both parts were merged on 2026-12-01. The error was a typo in the heading and
affected nothing else — the content of both entries is correct.

---

## 2026-12-01 — Part 2d: fix event pagination (C9) and role-entry ledger key (C11)

### Why

A third real test-network run showed 10 of 11 checks passing. Two harness
problems remained:

1. **C9** failed with `{"code":-32602,"message":"ledger ranges and cursor
   cannot both be set"}`. The `fetchAllContractEvents` helper sent `startLedger`
   on every page and put `limit` at the top level. The RPC only accepts
   `startLedger` on the first request; follow-up requests must use only
   `pagination: { cursor, limit }`.

2. **C11** printed "(key not found)" for the pauser's `RoleMember` entry
   because the ledger key was built as an `ScVal::Map`. The real encoding for
   a `#[contracttype]` tuple-enum variant is `ScVal::Vec([Symbol(variant),
   ...fields])`. The snapshot files under `contracts/demo/test_snapshots/`
   already showed this.

Neither problem was in the contract.

### Task 1 — Event pagination fix (`testnet/lib.mjs`)

Rewrote the request-building loop in `fetchAllContractEvents`:

- First request: `{ startLedger, filters: [...], pagination: { limit } }` — no cursor.
- Follow-up requests: `{ filters: [...], pagination: { cursor, limit } }` — no `startLedger`, no top-level `limit`.

Pagination stops when the page is empty, shorter than `pageSize`, or carries
no cursor. The page-bound error message and `EVENTS_MAX_PAGES` constant are
unchanged.

### Task 2 — Role-entry ledger key (`testnet/lib.mjs`, `testnet/run.mjs`)

Added `roleMemberLedgerKey(contractId, role, accountAddress)` to `lib.mjs`.
It returns a `base64` XDR `LedgerKey.contractData` with:

- key: `ScVal::Vec([Symbol("RoleMember"), Symbol(role), Address(account)])`
- durability: persistent

The shape is confirmed by the snapshot files (`"vec": [{"symbol": "RoleMember"}, ...]`,
`"durability": "persistent"`).

Replaced the inline map-based key in C11 of `run.mjs` with the helper.

The C11 logic now fails (instead of silently passing) if `liveUntilLedgerSeq`
is unreadable for the pauser's entry before the bump. The log and
`docs/testnet.md` carry the explicit, labelled message when the entry is
already above the threshold:

> "extension not observable this run: remaining life X is above threshold Y;
>  unit tests cover the extension"

This is not presented as evidence that the bump extends the TTL; only the
sandboxed unit tests prove that.

`roleMemberLedgerKey` is added to the preflight required-helpers list.

No `RoleCount` or `RoleAdminOf` helpers were added; the harness does not
read those entries.

### Task 3 — Tests (`testnet/test/lib.test.mjs`)

Added 16 tests across two new describe blocks:

**`fetchAllContractEvents — pagination` (6 tests)**

All use a fake `fetchFn` that records every request body; no network.

- 3 pages (2+2+1 events at pageSize 2): all 5 events returned, `pages=3`.
- Request 1 has `startLedger` and `pagination.limit`, no `pagination.cursor`.
- Requests 2 and 3 have `pagination.cursor` equal to the cursor from the
  previous page, no `startLedger`, no top-level `limit`.
- Single short page stops after one request.
- Page bound throws when the fake keeps returning full pages with cursors.
- Empty first page stops immediately.

**`roleMemberLedgerKey` (4 tests)**

- Returns a base64 string.
- XDR decodes to a `contractData` key whose inner `ScVal` is a Vec of three
  items: `Symbol("RoleMember")`, `Symbol(role)`, `Address`.
- Durability is persistent.
- Snapshot test: searches `contracts/demo/test_snapshots/test/` for any file
  containing `"RoleMember"` (by folder scan, not by hardcoded name) and
  asserts that the key shape is a vec with `Symbol("RoleMember")` first and
  durability `"persistent"`.

Fake contract IDs in tests are built via `StrKey.encodeContract(...)` to
avoid hardcoded strings that the `no-contract-ids` guard would flag.

### Task 4 — Changelog date correction (append only)

Appended a note (see the entry immediately above this one) stating that the
Part 2b heading dated 2026-12-05 and the Part 2c heading dated 2026-12-06
were typos. The correct dates are both 2026-12-01 (from `git log`). The
earlier entries were not edited.

### Task 5 — Docs (`docs/testnet.md`)

Added two pitfall entries (15 and 16):

- 15: `getEvents` pagination — `startLedger` on the first request only; later
  requests use only `pagination: { cursor, limit }`.
- 16: Ledger key encoding — a `#[contracttype]` enum key is a `ScVal::Vec`,
  not a map; persistent entries need persistent durability.

Updated the C11 row in the checks table to reflect the new fail-on-missing-key
behaviour and the explicit "extension not observable" label.

No live pass counts, results, or contract IDs were written into any doc.

### Counts

- Rust tests: 83 (unchanged; no contract-source changes).
- Node offline tests: 89 (79 before + 10 new).
- `git diff main -- access-control/src contracts/demo/src` is empty.

---

## 2026-12-01 — Part 3: record real testnet evidence

### Why

All 11 harness checks passed in the first complete run after the Part 2d
fixes. This part records that evidence honestly, updates the guard test to
allow the deployed contract ID in a fixed set of documentation files, and
brings the README and claims-audit up to date.

### Task 1 — `docs/testnet-run.md` (new file)

Created with:

- Run environment: Stellar testnet, `testnet/run.mjs`, `@stellar/stellar-sdk`
  13.3.0, Node v24.
- WASM: `soroban_access_demo.wasm`, 29,587 bytes,
  SHA-256 `94b0d21b7df8c47d6e03fe9e5901b23e9c26ff8babff5e1debd430847bd4d2fa`.
- Contract ID and explorer link; deploy salt and first ledger (6013400).
- Results table (C1–C11): all PASS, with the error codes seen and what each
  check proved.
- C9 event-count table: all 10 topics matched exactly (20 events total).
- C11 TTL note: instance and RoleMember entries had 120,922 and 120,924
  ledgers remaining (above the 100,800 threshold), so the bump correctly did
  nothing. The extension is not shown by this run; unit tests prove it.
- All 24 on-chain transactions as explorer links.
- Reproduction instructions (exact commands from `docs/testnet.md`).
- "What this run does not prove" section: TTL extension, single-run caveat,
  testnet only, demo/unaudited caveat, presence vs absence of bugs.

### Task 2 — no-contract-ids guard updated

Added `DEPLOYED_CONTRACT_ID` constant and `ALLOWED_FILES` set to
`testnet/test/no-contract-ids.test.mjs`. The deployed ID may appear only in
`docs/testnet-run.md`, `README.md`, `docs/claims-audit.md`, and the test
file itself. Any other ID, or this ID in any other file, still fails.

Added 7 unit tests in a new `describe` block: allowed files pass; a
src-like path fails; a non-allowlisted testnet/ path fails; a different
well-formed ID in an allowed file fails; a different ID anywhere fails.
Fake IDs are built via `StrKey.encodeContract` to avoid hardcoded strings.

Updated `scripts/check_claims.sh` to accept `live (testnet)` as a valid
row status and allow it (alongside `not yet run`) in the live-network row
check.

### Task 3 — README "Testnet evidence" section

Added a `Testnet evidence` bullet in "Status and limits" with the contract
explorer link, a link to `docs/testnet-run.md`, and a one-line limits note.
Updated the top-level status note to reference the passed run. The
"Not audited" and "Not deployed on mainnet" bullets are retained.

### Task 4 — `docs/claims-audit.md` updated

Added `live (testnet)` to the status legend. Updated rows 65–75 (C1–C11)
from `not yet run` to `live (testnet)` with references to
`docs/testnet-run.md`. Row 75 (C11) notes that the TTL extension was not
observable and is proven only by unit tests. Rows 16 (not on mainnet) and
43 (not audited) remain `not yet run`.

### Task 5 — ROADMAP and CHANGELOG

Moved the testnet-run and docs-evidence items from "Next" to "Today" in
`ROADMAP.md`. Remaining "Next" item: fixes for anything a review finds.

No contract source was changed. `git diff main -- access-control/src
contracts/demo/src` is empty.

### Counts

- Rust tests: 83 (unchanged).
- Node offline tests: 96 (89 before + 7 new in `no-contract-ids.test.mjs`).

---

## 2026-12-01 — Part 3c: three leftover stale lines

### Why

Three small inconsistencies remained after Part 3b:

1. `docs/claims-audit.md` line 10 still said "no test-network run has been
   recorded yet" inside the definition of `not yet run`. That phrase is now
   false since the run is recorded.

2. `ROADMAP.md` "Next" item 1 said "Docs updated with live evidence — done".
   A finished item does not belong under "Next"; it was already described
   under "Today".

3. `docs/testnet.md` logged the first two run attempts with dates 2026-12-05
   and 2026-12-06. Both are later than the real work date (2026-12-01, per
   the CHANGELOG correction note added in Part 2d). The docs file carried the
   original typos without correction.

### What changed

- **`docs/claims-audit.md` line 10**: "not yet run" definition reworded.
  Old: "the claim is about live-network behaviour; no test-network run has
  been recorded yet."
  New: "the claim is about live-network behaviour that no test has checked
  (for example mainnet deployment, or a professional audit)."

- **`ROADMAP.md` "Next"**: item 1 ("Docs updated with live evidence — done")
  removed. Item 2 renumbered to item 1. "Next" now contains one item only.

- **`docs/testnet.md`**: both attempt dates corrected from 2026-12-05 /
  2026-12-06 to 2026-12-01. CHANGELOG headings were not touched (append-only;
  the correction note already exists there).

### What was not changed

- `access-control/src/` and `contracts/demo/src/` — untouched.
- CHANGELOG headings — append-only; the existing correction note covers them.
- All other docs — no further out-of-range dates found outside CHANGELOG.

### Counts

- Rust tests: 83 (unchanged).
- Node offline tests: 96 (unchanged).
- `git diff main -- access-control/src contracts/demo/src` is empty.
