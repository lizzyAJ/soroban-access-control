# Claims audit

This table lists every factual claim in `README.md`, `SECURITY.md`, and
`docs/design.md`. Each row gives the source, the claim, where the backing code
or test lives, and a status.

Statuses:
- **test-backed** — a named test verifies the claim.
- **code-only** — the claim is backed by code but no dedicated test name.
- **not yet run** — the claim is about live-network behaviour that no test has checked (for example mainnet deployment, or a professional audit).
- **live (testnet)** — a completed testnet run backs the claim; see [docs/testnet-run.md](testnet-run.md).

---

## README.md claims

| # | Claim | Code location | Test name | Status |
|---|-------|--------------|-----------|--------|
| 1 | `__constructor` sets the owner atomically at deployment | `contracts/demo/src/lib.rs` `__constructor()` | `test_constructor_sets_owner` | test-backed |
| 2 | `__constructor` cannot be called a second time | `access-control/src/lib.rs` `init()` | `test_constructor_cannot_be_called_twice` | test-backed |
| 3 | The owner can manage every role | `access-control/src/roles.rs` `require_grant_authority()` | `test_grant_role_happy_path_mock_all` | test-backed |
| 4 | `has_role` is a pure read | `access-control/src/roles.rs` `has_role()` | `test_grant_role_happy_path_mock_all` | test-backed |
| 5 | `require_role` calls `require_auth` and fails if role not held | `access-control/src/roles.rs` `require_role()` | `test_require_role_fails_for_non_member` | test-backed |
| 6 | The owner does not implicitly satisfy `require_role` | `access-control/src/roles.rs` `require_role()` | `test_require_role_fails_for_owner_without_role` | test-backed |
| 7 | A `pauser` can pause | `access-control/src/pause.rs` `pause()` | `test_pauser_role_can_pause` | test-backed |
| 8 | Only the owner can unpause | `access-control/src/pause.rs` `unpause()` | `test_pauser_cannot_unpause` | test-backed |
| 9 | The owner stays in charge until `accept_ownership` is called | `access-control/src/ownership.rs` | `test_old_owner_retains_power_before_acceptance` | test-backed |
| 10 | `accept_ownership` must be called before the expiry ledger | `access-control/src/ownership.rs` `accept_ownership()` | `test_accept_ownership_after_expiry_fails` | test-backed |
| 11 | The owner can cancel a pending transfer | `access-control/src/ownership.rs` `cancel_ownership_transfer()` | `test_cancel_ownership_transfer` | test-backed |
| 12 | A new transfer replaces the old pending one | `access-control/src/ownership.rs` | `test_new_transfer_replaces_old_pending` | test-backed |
| 13 | Every change emits an event | `access-control/src/events.rs` | `test_role_granted_event`, `test_role_revoked_event`, `test_role_renounced_event`, `test_role_admin_set_event`, `test_paused_event`, `test_unpaused_event`, `test_ownership_transfer_started_event`, `test_ownership_accepted_event`, `test_ownership_cancelled_event` | test-backed |
| 14 | `bump_role` extends TTL for an existing member | `access-control/src/roles.rs` `bump_role()` | `test_bump_role_member_ttl_increases` | test-backed |
| 15 | `bump_role` does not create a role for a non-member | `access-control/src/roles.rs` `bump_role()` | `test_bump_role_on_non_member_does_not_create` | test-backed |
| 16 | Not deployed on mainnet | — | — | not yet run |
| 17 | A test-network run is recorded: all 11 harness checks passed on a freshly deployed demo contract; evidence in `docs/testnet-run.md` | `docs/testnet-run.md` | — | live (testnet) |
| 18 | No on-chain member list; only count is stored | `access-control/src/roles.rs`, `AcKey` enum | code-only | code-only |
| 19 | Error codes are stable | `access-control/src/errors.rs` | code-only | code-only |
| 20 | `valid_for_ledgers` must be at least 1 | `access-control/src/ownership.rs` | `test_zero_duration_rejected` | test-backed |
| 21 | `valid_for_ledgers` must not exceed `MAX_TRANSFER_DURATION` | `access-control/src/ownership.rs` | `test_too_large_duration_rejected` | test-backed |
| 22 | Functions before `init` fail, not panic | library public fns call `get_owner()` | `test_functions_before_init_fail_not_panic` | test-backed |
| 23 | Pausing twice returns `AlreadyPaused` | `access-control/src/pause.rs` | `test_pause_twice_returns_already_paused` | test-backed |
| 24 | Unpausing when not paused returns `NotPaused` | `access-control/src/pause.rs` | `test_unpause_when_not_paused_returns_error` | test-backed |
| 25 | Member count stays correct across grant/revoke/renounce | `access-control/src/roles.rs` | `test_member_count_consistency_property`, `test_member_count_consistency_property_varied` | test-backed |
| 26 | Double-granting does not increment count twice | `access-control/src/roles.rs` | `test_member_count_idempotent_on_double_grant` | test-backed |
| 27 | Revoking a non-member does not change count | `access-control/src/roles.rs` | `test_revoke_non_member_does_not_change_count` | test-backed |
| 28 | Role admin delegation works | `access-control/src/roles.rs` | `test_role_admin_delegation_works` | test-backed |
| 29 | Role admin delegation stops after `set_role_admin` changes it | `access-control/src/roles.rs` | `test_role_admin_delegation_stops_after_change` | test-backed |
| 30 | A non-member cannot grant a role | `access-control/src/roles.rs` | `test_non_member_cannot_grant` | test-backed |
| 31 | `mock_all_auths` can hide missing auth; restricted `mock_auths` reveals it | `contracts/demo/src/test.rs` | `test_auth_contrast_mock_all_vs_restricted` | test-backed |
| 32 | `bump_role` also extends the count and admin-role entries | `access-control/src/roles.rs` `bump_role()` | `test_bump_role_count_ttl_increases`, `test_bump_role_admin_entry_ttl_increases_when_admin_set`, `test_bump_role_no_admin_entry_when_none_set` | test-backed |
| 33 | `bump_instance` extends the instance TTL | `access-control/src/lib.rs` `bump_instance()` | `test_bump_instance_extends_ttl` | test-backed |
| 34 | Grant/revoke/renounce no-ops emit no event | `access-control/src/roles.rs` | `test_grant_role_no_op_emits_no_event`, `test_revoke_role_no_op_emits_no_event`, `test_renounce_role_no_op_emits_no_event` | test-backed |
| 35 | `revoke_role` and `renounce_role` extend the `RoleCount` TTL (decrement_count bumps TTL on every write) | `access-control/src/roles.rs` `decrement_count()` | `test_revoke_role_extends_count_ttl`, `test_renounce_role_extends_count_ttl` | test-backed |

## SECURITY.md claims

| # | Claim | Code location | Test name | Status |
|---|-------|--------------|-----------|--------|
| 36 | Initialisation front-running is prevented by `__constructor` | `contracts/demo/src/lib.rs` | `test_constructor_sets_owner`, `test_constructor_cannot_be_called_twice` | test-backed |
| 37 | `ac::init` requires the named owner's authorisation | `access-control/src/lib.rs` `init()` | `test_init_requires_owner_auth` | test-backed |
| 38 | A caller cannot gain a role without grant | `access-control/src/roles.rs` `require_grant_authority()` | `test_non_member_cannot_grant`, `test_grant_role_wrong_signer_fails` | test-backed |
| 39 | `require_auth` is always called before state changes | all public fns in library | `test_pause_no_auth_fails`, `test_renounce_role_no_auth_fails`, `test_transfer_ownership_no_auth_fails`, `test_set_value_operator_no_auth_fails` | test-backed |
| 40 | Accepting a transfer after expiry fails | `access-control/src/ownership.rs` | `test_accept_ownership_after_expiry_fails` | test-backed |
| 41 | Accepting a transfer with the wrong address fails | `access-control/src/ownership.rs` | `test_accept_ownership_wrong_address_fails` | test-backed |
| 42 | No owner recovery if owner key is lost | no recovery fn exists | code-only | code-only |
| 43 | Library has not been professionally audited | — | — | not yet run |
| 44 | `bump_instance` extends the instance TTL; the library never extends it automatically (`Owner`, `Paused`, `PendingOwner`, `PendingExpiry` expire without an explicit call) | `access-control/src/lib.rs` `bump_instance()` | `test_bump_instance_extends_ttl` | test-backed |

## docs/design.md claims

| # | Claim | Code location | Test name | Status |
|---|-------|--------------|-----------|--------|
| 45 | Instance storage keys: Owner, Paused, PendingOwner, PendingExpiry | `access-control/src/keys.rs` | code-only | code-only |
| 46 | Persistent storage keys: RoleMember, RoleAdminOf, RoleCount | `access-control/src/keys.rs` | code-only | code-only |
| 47 | `set_role_admin` is owner-only | `access-control/src/roles.rs` `set_role_admin()` | `test_set_role_admin_owner_only` | test-backed |
| 48 | `renounce_role` calls `account.require_auth()` | `access-control/src/roles.rs` `renounce_role()` | `test_renounce_role_no_auth_fails` | test-backed |
| 49 | `MAX_TRANSFER_DURATION` = 6,307,200 ledgers | `access-control/src/ownership.rs` | `test_too_large_duration_rejected` | test-backed |
| 50 | `accept_ownership` with no pending transfer returns `NoPendingOwner` | `access-control/src/ownership.rs` | `test_accept_ownership_no_pending_fails` | test-backed |
| 51 | `cancel_ownership_transfer` with no pending returns `NoPendingOwner` | `access-control/src/ownership.rs` | `test_cancel_no_pending_fails` | test-backed |
| 52 | Event topics are stable (documented names) | `access-control/src/events.rs` | `test_role_granted_event`, `test_paused_event`, `test_ownership_transfer_started_event` | test-backed |
| 53 | ROLE_TTL_EXTEND_TO ≈ 1 year | `access-control/src/roles.rs` | code-only | code-only |
| 54 | Library does not manage upgrades | no upgrade fn exists | code-only | code-only |
| 55 | Library does not hold funds | no payment fn exists | code-only | code-only |
| 56 | Grant no-op emits no event | `access-control/src/roles.rs` `grant_role()` | `test_grant_role_no_op_emits_no_event` | test-backed |
| 57 | Revoke no-op emits no event | `access-control/src/roles.rs` `revoke_role()` | `test_revoke_role_no_op_emits_no_event` | test-backed |
| 58 | Renounce no-op emits no event | `access-control/src/roles.rs` `renounce_role()` | `test_renounce_role_no_op_emits_no_event` | test-backed |
| 59 | `bump_role` extends RoleMember, RoleCount, and RoleAdminOf | `access-control/src/roles.rs` `bump_role()` | `test_bump_role_member_ttl_increases`, `test_bump_role_count_ttl_increases`, `test_bump_role_admin_entry_ttl_increases_when_admin_set` | test-backed |
| 60 | Library is no_std when compiled for wasm | `access-control/src/lib.rs` attr | code-only | code-only |
| 61 | `init` requires `__constructor` pattern (front-running safety) | `access-control/src/lib.rs`, `contracts/demo/src/lib.rs` | `test_init_requires_owner_auth` | test-backed |
| 62 | `set_role_admin` extends the `RoleAdminOf` entry TTL | `access-control/src/roles.rs` `set_role_admin()` | `test_set_role_admin_extends_ttl` | test-backed |
| 63 | In SDK 30 test environment, expired entries are auto-restored, not permanently lost | `access-control/src/roles.rs`; SDK migration docs | `test_expired_entry_is_auto_restored_not_lost` | test-backed |
| 64 | Calling `bump_role` before expiry keeps TTL at `ROLE_TTL_EXTEND_TO`, not at auto-restore floor | `access-control/src/roles.rs` `bump_role()` | `test_bump_role_before_expiry_keeps_full_ttl` | test-backed |

## testnet/run.mjs checks (C1–C11)

| # | Claim | Code location | Test name / Evidence | Status |
|---|-------|--------------|-----------|--------|
| 65 | C1: `owner()` returns the owner set at deploy time; second `__constructor` call rejected | `testnet/run.mjs` check C1 | C1 passed — see [docs/testnet-run.md](testnet-run.md) | live (testnet) |
| 66 | C2: Owner grants `operator` to A on-chain; `has_role` true; `role_member_count` = 1 | `testnet/run.mjs` check C2 | C2 passed — see [docs/testnet-run.md](testnet-run.md) | live (testnet) |
| 67 | C3: Operator A calls `set_value(42)` on-chain; `get_value()` returns 42 | `testnet/run.mjs` check C3 | C3 passed — see [docs/testnet-run.md](testnet-run.md) | live (testnet) |
| 68 | C4: Outsider's `set_value` rejected in simulation with MissingRole (code 4) | `testnet/run.mjs` check C4 | C4 passed — see [docs/testnet-run.md](testnet-run.md) | live (testnet) |
| 69 | C5: Outsider's `grant_role` rejected in simulation with Unauthorised (code 3) | `testnet/run.mjs` check C5 | C5 passed — see [docs/testnet-run.md](testnet-run.md) | live (testnet) |
| 70 | C6: Full pause cycle; double pause rejected with AlreadyPaused | `testnet/run.mjs` check C6 | C6 passed — see [docs/testnet-run.md](testnet-run.md) | live (testnet) |
| 71 | C7: Role admin delegation; after admin role moved, C's grant rejected with Unauthorised | `testnet/run.mjs` check C7 | C7 passed — see [docs/testnet-run.md](testnet-run.md) | live (testnet) |
| 72 | C8: Revoke D; A renounces; noop revoke leaves count unchanged | `testnet/run.mjs` check C8 | C8 passed — see [docs/testnet-run.md](testnet-run.md) | live (testnet) |
| 73 | C9: Expected events present in getEvents; noop revoke emits no event | `testnet/run.mjs` check C9 | C9 passed (20 events, all counts matched) — see [docs/testnet-run.md](testnet-run.md) | live (testnet) |
| 74 | C10: Full ownership transfer; expired transfer rejected with TransferExpired; zero duration with InvalidDuration | `testnet/run.mjs` check C10 | C10 passed — see [docs/testnet-run.md](testnet-run.md) | live (testnet) |
| 75 | C11: Instance TTL and role-member TTL read before/after bump_instance and bump_role; bump_role non-member rejected with RoleNotFound | `testnet/run.mjs` check C11 | C11 passed; TTL extension not observable (entries already above threshold — 120,922 and 120,924 ledgers remaining vs 100,800 threshold); extension proven by unit tests only — see [docs/testnet-run.md](testnet-run.md) | live (testnet) |
