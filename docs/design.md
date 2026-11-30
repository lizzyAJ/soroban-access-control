# Design notes — soroban-access-control

This document describes every design decision in the library. Keep it in sync
with the code. When a decision changes, update this file and add an entry to
`CHANGELOG.md`.

---

## 1. Storage key namespace

All keys are wrapped in one `#[contracttype]` enum named `AcKey` (defined in
`access-control/src/keys.rs`). This prevents collisions with the host
contract's own storage keys.

| Key | Storage tier | Lifetime |
|-----|-------------|---------|
| `AcKey::Owner` | Instance | Lives as long as the contract instance |
| `AcKey::Paused` | Instance | Lives as long as the contract instance |
| `AcKey::PendingOwner` | Instance | Lives as long as the contract instance |
| `AcKey::PendingExpiry` | Instance | Lives as long as the contract instance |
| `AcKey::RoleMember(role, account)` | Persistent | Expires unless bumped; see §8 |
| `AcKey::RoleAdminOf(role)` | Persistent | Expires unless bumped |
| `AcKey::RoleCount(role)` | Persistent | Expires unless bumped |

---

## 2. Owner

One owner address is set once by `init`. The function fails with
`AccessError::AlreadyInitialised` if called a second time. The owner is stored
in instance storage under `AcKey::Owner`.

The owner has implicit authority over every role (can grant and revoke without
being a member of the admin role). The owner cannot be `None`; once set,
ownership is transferred only through the two-step process (§6).

---

## 3. Roles

A role is a `soroban_sdk::Symbol` — for example `Symbol::new(&env, "operator")`
or `symbol_short!("pauser")`.

### Granting and revoking

```text
grant_role(env, caller, role, account)
revoke_role(env, caller, role, account)
```

Both require `caller.require_auth()`. The caller must be:

- the current owner, **or**
- a member of that role's admin role (if one is set via `set_role_admin`).

By default a role has no admin role, so only the owner can manage it.
Granting a role that is already held is idempotent: no error, member count
does not increment twice. Revoking a role that is not held is also idempotent.

### Admin roles

```text
set_role_admin(env, caller, role, admin_role)
```

Owner-only. After this call, accounts that hold `admin_role` can grant and
revoke `role`.

### Renouncing

```text
renounce_role(env, account, role)
```

An account may remove itself from a role. `account.require_auth()` is called.
This does not affect ownership.

### Member count

A per-role counter (`AcKey::RoleCount`) is kept in persistent storage. It
increments on grant (when the account did not already hold the role) and
decrements on revoke/renounce. It never goes below zero.

---

## 4. Checking a role

```text
has_role(env, role, account) -> bool          // pure read, no side effects
require_role(env, account, role)              // calls require_auth, fails if not member
```

`require_role` calls `account.require_auth()` and returns
`Err(AccessError::MissingRole)` if the account does not hold the role.

**The owner does not implicitly satisfy `require_role`.** The host contract
decides whether the owner may also act in a given function. The demo contract
shows the pattern: check `is_owner` first, then fall through to `require_role`
for non-owners.

---

## 5. Pause

```text
pause(env, caller)            // caller must be owner or pauser
unpause(env, caller)          // owner only
is_paused(env) -> bool        // pure read
require_not_paused(env)       // fails with AccessError::Paused if paused
```

A member of the `pauser` role can stop the contract but **cannot restart it**.
Only the owner can unpause. This is a deliberate asymmetry: an emergency pause
key should not also be a restart key.

Pausing an already-paused contract returns `AccessError::AlreadyPaused`.
Unpausing a contract that is not paused returns `AccessError::NotPaused`.

---

## 6. Two-step ownership transfer

```text
transfer_ownership(env, caller, new_owner, valid_for_ledgers)
accept_ownership(env, caller)
cancel_ownership_transfer(env, caller)
```

`transfer_ownership` is owner-only. It records the candidate and an expiry
ledger (`current_ledger + valid_for_ledgers`) in instance storage. Starting a
new transfer replaces any existing pending one.

`valid_for_ledgers` must be at least 1 and at most `MAX_TRANSFER_DURATION`
(6,307,200 ledgers, roughly 1 year at 5 s/ledger). Values outside that range
return `AccessError::InvalidDuration`. Overflow in the addition also returns
`AccessError::InvalidDuration`.

`accept_ownership` requires the pending owner's auth and must be called at or
before the expiry ledger. After acceptance, the pending state is cleared and
the new owner is active.

`cancel_ownership_transfer` removes the pending state without changing the
owner. It fails with `AccessError::NoPendingOwner` if there is nothing pending.

**If the owner key is lost before a transfer completes, there is no recovery.**

---

## 7. Events

Every state change emits a typed event using `#[contractevent]`. Topics and
data are listed below. All type names live in `access-control/src/events.rs`.

### Role events

| Event type | Topics | Data fields |
|-----------|--------|-------------|
| `RoleGranted` | `"ac_role_g"`, `role: Symbol`, `account: Address` | `granter: Address` |
| `RoleRevoked` | `"ac_role_r"`, `role: Symbol`, `account: Address` | `revoker: Address` |
| `RoleRenounced` | `"ac_renoun"`, `role: Symbol`, `account: Address` | _(none)_ |
| `RoleAdminSet` | `"ac_adm_s"`, `role: Symbol` | `admin_role: Symbol` |

### Pause events

| Event type | Topics | Data fields |
|-----------|--------|-------------|
| `Paused` | `"ac_paused"` | `pauser: Address` |
| `Unpaused` | `"ac_unpaus"` | `account: Address` |

### Ownership events

| Event type | Topics | Data fields |
|-----------|--------|-------------|
| `OwnershipTransferStarted` | `"ac_own_s"` | `current_owner: Address`, `new_owner: Address`, `expiry_ledger: u32` |
| `OwnershipAccepted` | `"ac_own_a"` | `new_owner: Address` |
| `OwnershipCancelled` | `"ac_own_c"` | `owner: Address` |

Topics and data field names are stable. Do not rename them in a future release
without a major version bump.

---

## 8. Archival and TTL

Role entries live in persistent storage. Persistent storage entries expire if
they are not touched for a long enough period. The library extends the TTL of a
role entry every time it is granted (`ROLE_TTL_EXTEND_TO` = 2,073,600 ledgers,
roughly 1 year). The count key TTL is extended alongside the member entry.

```text
bump_role(env, role, account)
```

Anyone can call `bump_role` to extend an existing role entry's TTL. If the
account does not currently hold the role, `bump_role` returns
`AccessError::RoleNotFound` and does **not** create any entry.

**Operational concern:** Role entries that are never touched will eventually
expire. Operators of a contract should call `bump_role` for long-lived roles
before they approach expiry. Monitoring TTL from an indexer and automating
`bump_role` calls is good practice.

---

## 9. No enumeration

The library does not store a list of members for any role. Only the count is
stored on-chain. To enumerate members, read the `RoleGranted`, `RoleRevoked`,
and `RoleRenounced` events, or use a Stellar indexer. This is a deliberate
choice to keep storage costs bounded.

---

## 10. Error codes

The `AccessError` enum is defined in `access-control/src/errors.rs`.

| Code | Name | When |
|------|------|------|
| 1 | `NotInitialised` | A function was called before `init`. |
| 2 | `AlreadyInitialised` | `init` was called a second time. |
| 3 | `Unauthorised` | The caller does not have permission for this action. |
| 4 | `MissingRole` | The account does not hold the required role. |
| 5 | `Paused` | The contract is paused and the function requires it not to be. |
| 6 | `NotPaused` | `unpause` was called but the contract is not paused. |
| 7 | `NoPendingOwner` | `accept_ownership` or `cancel_ownership_transfer` with no pending transfer. |
| 8 | `TransferExpired` | The pending ownership transfer's expiry ledger has passed. |
| 9 | `InvalidDuration` | `valid_for_ledgers` is 0, exceeds `MAX_TRANSFER_DURATION`, or would overflow. |
| 10 | `AlreadyPaused` | `pause` was called but the contract is already paused. |
| 11 | `RoleNotFound` | `bump_role` was called for an account that does not hold the role. |

**Codes are stable.** Once assigned, a code number and its meaning will not
change in a future release without a major version bump.

---

## 11. What the library does not do

- **Contract upgrades.** It does not manage `update_current_contract_wasm` or
  any upgrade gate.
- **Funds.** It does not hold, receive, or move any tokens or native lumens.
- **Audit.** It has not been professionally audited. Use it as a starting
  point; review the code before deploying with real funds.
