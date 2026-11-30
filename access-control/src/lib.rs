//! # soroban-access-control
//!
//! A library for Soroban smart contracts that provides:
//!
//! - **Roles**: symbol-named roles with per-role admin delegation.
//! - **Emergency pause**: the owner or a `pauser` can stop the contract; only
//!   the owner can restart it.
//! - **Two-step ownership transfer**: the new owner must actively accept
//!   within a time window.
//!
//! ## Quick start
//!
//! Call `init` from your contract's `__constructor` so initialisation is
//! atomic with deployment and cannot be front-run. See [`init`] for details.
//!
//! The demo contract in `contracts/demo/` shows the full integration.
//! The README has a 20-line example that is proven to compile by
//! `contracts/demo/tests/readme_example.rs`.
//!
//! ## What it does not do
//!
//! - It does not manage contract upgrades.
//! - It does not hold or move funds.
//! - It has not been professionally audited.
//!
//! ## `no_std` note
//!
//! This crate is `#![no_std]` when compiled for the `wasm32` target family
//! (i.e. for a real Soroban deployment). When compiled for the host (tests),
//! the standard library is available.

#![cfg_attr(target_family = "wasm", no_std)]

pub mod errors;
pub mod events;
pub mod keys;
pub mod ownership;
pub mod pause;
pub mod roles;

pub use errors::AccessError;
pub use ownership::{
    accept_ownership, cancel_ownership_transfer, transfer_ownership, MAX_TRANSFER_DURATION,
};
pub use pause::{is_paused, pause, require_not_paused, unpause};
pub use roles::{
    bump_role, grant_role, has_role, renounce_role, require_role, revoke_role, role_member_count,
    set_role_admin, ROLE_TTL_EXTEND_TO, ROLE_TTL_THRESHOLD,
};
// bump_instance is defined below and is part of this module's public API.

use errors::AccessError as E;
use keys::AcKey;
use soroban_sdk::{Address, Env};

/// TTL threshold for instance storage. Below this remaining TTL a bump is applied.
///
/// Matches the persistent storage threshold so a single `bump_instance` call
/// keeps the library's instance state alive for the same window.
pub const INSTANCE_TTL_THRESHOLD: u32 = roles::ROLE_TTL_THRESHOLD;

/// TTL target for instance storage after a bump.
///
/// Matches the persistent storage extend-to constant.
pub const INSTANCE_TTL_EXTEND_TO: u32 = roles::ROLE_TTL_EXTEND_TO;

/// Initialises the access-control library for a contract.
///
/// Sets the owner to `owner` and requires `owner` to authorise the call.
/// May only be called once; subsequent calls return
/// `Err(AccessError::AlreadyInitialised)`.
///
/// # Security
///
/// **Call this only from your contract's `__constructor`**, not from a
/// separate public function. A public `init` function can be front-run:
/// anyone watching the network can call it before you, taking ownership
/// of your contract. A `__constructor` runs atomically inside the
/// deployment transaction, so no other transaction can intervene.
///
/// # Example
///
/// See `contracts/demo/src/lib.rs` for a full example. The pattern is:
///
/// ```text
/// pub fn __constructor(env: Env, owner: Address) -> Result<(), AccessError> {
///     soroban_access_control::init(&env, &owner)
/// }
/// ```
///
/// The README also contains a compilable integration example tested in
/// `contracts/demo/tests/readme_example.rs`.
pub fn init(env: &Env, owner: &Address) -> Result<(), E> {
    if env
        .storage()
        .instance()
        .get::<_, Address>(&AcKey::Owner)
        .is_some()
    {
        return Err(E::AlreadyInitialised);
    }
    owner.require_auth();
    env.storage().instance().set(&AcKey::Owner, owner);
    Ok(())
}

/// Returns the current owner, or `Err(AccessError::NotInitialised)` if the
/// library has not been set up yet.
pub fn owner(env: &Env) -> Result<Address, E> {
    env.storage()
        .instance()
        .get::<_, Address>(&AcKey::Owner)
        .ok_or(E::NotInitialised)
}

/// Extends the TTL of the contract instance storage.
///
/// The library's `Owner`, `Paused`, `PendingOwner`, and `PendingExpiry` keys
/// all live in instance storage. Instance storage expires if the contract's
/// instance entry is not refreshed. Call `bump_instance` periodically to keep
/// the library's state alive.
///
/// Anyone may call this function; it only extends TTL and changes no state.
pub fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}
