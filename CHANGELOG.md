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
