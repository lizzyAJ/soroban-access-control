# Claims audit

This table lists every factual claim in `README.md`, `SECURITY.md`, and
`docs/design.md`. Each row gives the source, the claim, where the backing code
or test lives, and a status.

Statuses:
- **test-backed** — a named test verifies the claim.
- **code-only** — the claim is backed by code but no dedicated test name.
- **not yet run** — the claim is about live-network behaviour; no test-network run has been recorded yet.

---

## README.md claims

| # | Claim | Code location | Test name | Status |
|---|-------|--------------|-----------|--------|
| 1 | `init` can only be called once | `access-control/src/lib.rs` `init()` | `test_init_twice_fails` | test-backed |
| 2 | Owner address is set by `init` | `access-control/src/lib.rs` `init()` | `test_init_sets_owner` | test-backed |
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
| 14 | `bump_role` extends TTL for an existing member | `access-control/src/roles.rs` `bump_role()` | `test_bump_role_extends_ttl` | test-backed |
| 15 | `bump_role` does not create a role for a non-member | `access-control/src/roles.rs` `bump_role()` | `test_bump_role_on_non_member_does_not_create` | test-backed |
| 16 | Not deployed on mainnet | — | — | not yet run |
| 17 | No test-network run recorded yet | — | — | not yet run |
| 18 | No on-chain member list; only count is stored | `access-control/src/roles.rs`, `AcKey` enum | code-only | code-only |
| 19 | Error codes are stable (not change meaning) | `access-control/src/errors.rs` | code-only | code-only |
| 20 | `valid_for_ledgers` must be at least 1 | `access-control/src/ownership.rs` | `test_zero_duration_rejected` | test-backed |
| 21 | `valid_for_ledgers` must not exceed `MAX_TRANSFER_DURATION` | `access-control/src/ownership.rs` | `test_too_large_duration_rejected` | test-backed |
| 22 | Functions before `init` fail, not panic | `access-control/src/lib.rs`, all public fns | `test_functions_before_init_fail_not_panic` | test-backed |
| 23 | Pausing twice returns `AlreadyPaused` | `access-control/src/pause.rs` | `test_pause_twice_returns_already_paused` | test-backed |
| 24 | Unpausing when not paused returns `NotPaused` | `access-control/src/pause.rs` | `test_unpause_when_not_paused_returns_error` | test-backed |
| 25 | Member count stays correct across grant/revoke/renounce | `access-control/src/roles.rs` | `test_member_count_consistency_property`, `test_member_count_consistency_property_varied` | test-backed |
| 26 | Double-granting does not increment count twice | `access-control/src/roles.rs` | `test_member_count_idempotent_on_double_grant` | test-backed |
| 27 | Revoking a non-member does not change count | `access-control/src/roles.rs` | `test_revoke_non_member_does_not_change_count` | test-backed |
| 28 | Role admin delegation works | `access-control/src/roles.rs` | `test_role_admin_delegation_works` | test-backed |
| 29 | Role admin delegation stops after `set_role_admin` changes it | `access-control/src/roles.rs` | `test_role_admin_delegation_stops_after_change` | test-backed |
| 30 | A non-member cannot grant a role | `access-control/src/roles.rs` | `test_non_member_cannot_grant` | test-backed |
| 31 | `mock_all_auths` can hide missing auth; restricted `mock_auths` reveals it | `contracts/demo/src/test.rs` | `test_auth_contrast_mock_all_vs_restricted` | test-backed |

## SECURITY.md claims

| # | Claim | Code location | Test name | Status |
|---|-------|--------------|-----------|--------|
| 32 | A caller cannot gain a role without grant | `access-control/src/roles.rs` `require_grant_authority()` | `test_non_member_cannot_grant`, `test_grant_role_wrong_signer_fails` | test-backed |
| 33 | `require_auth` is always called before state changes | All public fns in library | `test_pause_no_auth_fails`, `test_renounce_role_no_auth_fails`, `test_transfer_ownership_no_auth_fails`, `test_set_value_operator_no_auth_fails` | test-backed |
| 34 | Accepting a transfer after expiry fails | `access-control/src/ownership.rs` | `test_accept_ownership_after_expiry_fails` | test-backed |
| 35 | Accepting a transfer with the wrong address fails | `access-control/src/ownership.rs` | `test_accept_ownership_wrong_address_fails` | test-backed |
| 36 | No owner recovery if owner key is lost | `access-control/src/ownership.rs` (no recovery fn) | code-only | code-only |
| 37 | Library has not been professionally audited | — | — | not yet run |

## docs/design.md claims

| # | Claim | Code location | Test name | Status |
|---|-------|--------------|-----------|--------|
| 38 | Instance storage keys: Owner, Paused, PendingOwner, PendingExpiry | `access-control/src/keys.rs` | code-only | code-only |
| 39 | Persistent storage keys: RoleMember, RoleAdminOf, RoleCount | `access-control/src/keys.rs` | code-only | code-only |
| 40 | `set_role_admin` is owner-only | `access-control/src/roles.rs` `set_role_admin()` | `test_set_role_admin_owner_only` | test-backed |
| 41 | `renounce_role` calls `account.require_auth()` | `access-control/src/roles.rs` `renounce_role()` | `test_renounce_role_no_auth_fails` | test-backed |
| 42 | `MAX_TRANSFER_DURATION` = 6,307,200 ledgers | `access-control/src/ownership.rs` | `test_too_large_duration_rejected` | test-backed |
| 43 | `accept_ownership` with no pending transfer returns `NoPendingOwner` | `access-control/src/ownership.rs` | `test_accept_ownership_no_pending_fails` | test-backed |
| 44 | `cancel_ownership_transfer` with no pending returns `NoPendingOwner` | `access-control/src/ownership.rs` | `test_cancel_no_pending_fails` | test-backed |
| 45 | Event topics are stable (documented names) | `access-control/src/events.rs` | `test_role_granted_event`, `test_paused_event`, `test_ownership_transfer_started_event` | test-backed |
| 46 | ROLE_TTL_EXTEND_TO ≈ 1 year | `access-control/src/roles.rs` | code-only | code-only |
| 47 | Library does not manage upgrades | no upgrade fn exists | code-only | code-only |
| 48 | Library does not hold funds | no payment fn exists | code-only | code-only |
