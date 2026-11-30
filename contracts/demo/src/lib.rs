//! # AccessDemo contract
//!
//! A minimal Soroban contract demonstrating `soroban-access-control`.
//!
//! It wires up all library functions and adds one protected business function,
//! `set_value`, which requires the caller to be either the owner or an
//! `operator`, and requires the contract to be unpaused.
//!
//! ## Initialisation
//!
//! This contract uses `__constructor` for initialisation. The constructor runs
//! atomically inside the deployment transaction, so nobody can call it before
//! the deployer and claim ownership. Do not add a separate public `init`
//! function; that pattern is vulnerable to front-running.

#![cfg_attr(target_family = "wasm", no_std)]

use soroban_access_control as ac;
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, symbol_short, Address, Env, Symbol,
};

/// Storage key for the demo's own value.
#[contracttype]
enum DemoKey {
    Value,
}

/// Event emitted when a value is set by `set_value`.
///
/// Topics: `("value_set", caller)`
/// Data: `{ value: u32 }`
#[contractevent(topics = ["value_set"])]
pub struct ValueSet {
    #[topic]
    pub caller: Address,
    pub value: u32,
}

#[contract]
pub struct AccessDemo;

#[contractimpl]
impl AccessDemo {
    // -----------------------------------------------------------------------
    // Initialisation via constructor
    // -----------------------------------------------------------------------

    /// Constructor: sets the owner atomically at deployment time.
    ///
    /// Because this runs inside the deployment transaction, no other
    /// transaction can call it first. The owner must authorise the call via
    /// `owner.require_auth()` inside `ac::init`.
    pub fn __constructor(env: Env, owner: Address) -> Result<(), ac::AccessError> {
        ac::init(&env, &owner)
    }

    /// Returns the current owner.
    pub fn owner(env: Env) -> Result<Address, ac::AccessError> {
        ac::owner(&env)
    }

    // -----------------------------------------------------------------------
    // Role management
    // -----------------------------------------------------------------------

    /// Grants `role` to `account`. `caller` must be the owner or the role's admin.
    pub fn grant_role(
        env: Env,
        caller: Address,
        role: Symbol,
        account: Address,
    ) -> Result<(), ac::AccessError> {
        ac::grant_role(&env, &caller, &role, &account)
    }

    /// Revokes `role` from `account`. `caller` must be the owner or the role's admin.
    pub fn revoke_role(
        env: Env,
        caller: Address,
        role: Symbol,
        account: Address,
    ) -> Result<(), ac::AccessError> {
        ac::revoke_role(&env, &caller, &role, &account)
    }

    /// Allows `account` to remove itself from `role`.
    pub fn renounce_role(env: Env, account: Address, role: Symbol) -> Result<(), ac::AccessError> {
        ac::renounce_role(&env, &account, &role)
    }

    /// Returns `true` if `account` holds `role`.
    pub fn has_role(env: Env, role: Symbol, account: Address) -> bool {
        ac::has_role(&env, &role, &account)
    }

    /// Sets the admin role for `role` to `admin_role`. Owner only.
    pub fn set_role_admin(
        env: Env,
        caller: Address,
        role: Symbol,
        admin_role: Symbol,
    ) -> Result<(), ac::AccessError> {
        ac::set_role_admin(&env, &caller, &role, &admin_role)
    }

    /// Returns the member count for `role`.
    pub fn role_member_count(env: Env, role: Symbol) -> u32 {
        ac::role_member_count(&env, &role)
    }

    // -----------------------------------------------------------------------
    // Pause
    // -----------------------------------------------------------------------

    /// Pauses the contract. Caller must be owner or pauser.
    pub fn pause(env: Env, caller: Address) -> Result<(), ac::AccessError> {
        ac::pause(&env, &caller)
    }

    /// Unpauses the contract. Owner only.
    pub fn unpause(env: Env, caller: Address) -> Result<(), ac::AccessError> {
        ac::unpause(&env, &caller)
    }

    /// Returns `true` if the contract is paused.
    pub fn is_paused(env: Env) -> bool {
        ac::is_paused(&env)
    }

    // -----------------------------------------------------------------------
    // Ownership transfer
    // -----------------------------------------------------------------------

    /// Initiates a two-step ownership transfer. Owner only.
    pub fn transfer_ownership(
        env: Env,
        caller: Address,
        new_owner: Address,
        valid_for_ledgers: u32,
    ) -> Result<(), ac::AccessError> {
        ac::transfer_ownership(&env, &caller, &new_owner, valid_for_ledgers)
    }

    /// Accepts the pending ownership transfer. Must be called by the pending owner.
    pub fn accept_ownership(env: Env, caller: Address) -> Result<(), ac::AccessError> {
        ac::accept_ownership(&env, &caller)
    }

    /// Cancels a pending ownership transfer. Owner only.
    pub fn cancel_ownership_transfer(env: Env, caller: Address) -> Result<(), ac::AccessError> {
        ac::cancel_ownership_transfer(&env, &caller)
    }

    // -----------------------------------------------------------------------
    // Role TTL and instance TTL
    // -----------------------------------------------------------------------

    /// Extends the TTL of an existing role entry. Anyone may call this.
    pub fn bump_role(env: Env, role: Symbol, account: Address) -> Result<(), ac::AccessError> {
        ac::bump_role(&env, &role, &account)
    }

    /// Extends the TTL of the contract instance storage.
    ///
    /// The library's owner, pause flag, and pending-transfer state all live in
    /// instance storage, which expires if not refreshed. Call this periodically.
    /// Anyone may call this.
    pub fn bump_instance(env: Env) {
        ac::bump_instance(&env)
    }

    // -----------------------------------------------------------------------
    // Business logic
    // -----------------------------------------------------------------------

    /// Sets a value. Requires the caller to be the owner or an `operator`,
    /// and the contract must not be paused.
    ///
    /// This shows how to allow both the owner and a role-holder to perform an
    /// action. The host contract makes the choice; `require_role` does not
    /// automatically let the owner through.
    pub fn set_value(env: Env, caller: Address, value: u32) -> Result<(), ac::AccessError> {
        ac::require_not_paused(&env)?;

        let operator = symbol_short!("operator");
        let is_owner = ac::owner(&env).map(|o| o == caller).unwrap_or(false);
        if !is_owner {
            // Require the caller to be an operator; this also calls
            // caller.require_auth() inside require_role.
            ac::require_role(&env, &caller, &operator)?;
        } else {
            // Owner path: still require their auth.
            caller.require_auth();
        }

        env.storage().instance().set(&DemoKey::Value, &value);
        ValueSet { caller, value }.publish(&env);
        Ok(())
    }

    /// Returns the stored value, or 0 if none has been set.
    pub fn get_value(env: Env) -> u32 {
        env.storage()
            .instance()
            .get::<_, u32>(&DemoKey::Value)
            .unwrap_or(0)
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod test;
