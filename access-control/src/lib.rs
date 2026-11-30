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
//! ```ignore
//! use soroban_sdk::{contract, contractimpl, symbol_short, Address, Env};
//! use soroban_access_control as ac;
//!
//! #[contract]
//! pub struct MyContract;
//!
//! #[contractimpl]
//! impl MyContract {
//!     pub fn init(env: Env, owner: Address) -> Result<(), ac::AccessError> {
//!         ac::init(&env, &owner)
//!     }
//!
//!     pub fn set_fee(env: Env, caller: Address, fee: u32) -> Result<(), ac::AccessError> {
//!         ac::require_not_paused(&env)?;
//!         ac::require_role(&env, &caller, &symbol_short!("operator"))?;
//!         // ... your logic here ...
//!         Ok(())
//!     }
//!
//!     pub fn pause(env: Env, caller: Address) -> Result<(), ac::AccessError> {
//!         ac::pause(&env, &caller)
//!     }
//! }
//! ```
//!
//! See [`docs/design.md`](https://github.com/your-org/soroban-access-control/blob/main/docs/design.md)
//! for the full design and event reference.
//!
//! ## What it does not do
//!
//! - It does not manage contract upgrades.
//! - It does not hold or move funds.
//! - It has not been professionally audited.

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

use errors::AccessError as E;
use keys::AcKey;
use soroban_sdk::{Address, Env};

/// Initialises the access-control library for a contract.
///
/// Sets the owner to `owner`. May only be called once; subsequent calls return
/// `Err(AccessError::AlreadyInitialised)`.
///
/// # Example
///
/// ```ignore
/// pub fn init(env: Env, owner: Address) -> Result<(), AccessError> {
///     soroban_access_control::init(&env, &owner)
/// }
/// ```
pub fn init(env: &Env, owner: &Address) -> Result<(), E> {
    if env
        .storage()
        .instance()
        .get::<_, Address>(&AcKey::Owner)
        .is_some()
    {
        return Err(E::AlreadyInitialised);
    }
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
