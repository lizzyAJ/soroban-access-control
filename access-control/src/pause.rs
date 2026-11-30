use soroban_sdk::{Address, Env};

use crate::errors::AccessError;
use crate::events;
use crate::keys::AcKey;
use crate::roles;

fn get_owner(env: &Env) -> Result<Address, AccessError> {
    env.storage()
        .instance()
        .get::<_, Address>(&AcKey::Owner)
        .ok_or(AccessError::NotInitialised)
}

/// Returns `true` if the contract is currently paused.
pub fn is_paused(env: &Env) -> bool {
    env.storage()
        .instance()
        .get::<_, bool>(&AcKey::Paused)
        .unwrap_or(false)
}

/// Fails with `Err(AccessError::Paused)` if the contract is paused.
///
/// Call this at the start of any function that must not run while paused.
pub fn require_not_paused(env: &Env) -> Result<(), AccessError> {
    if is_paused(env) {
        Err(AccessError::Paused)
    } else {
        Ok(())
    }
}

/// Pauses the contract.
///
/// `caller` must authorise the call and must be either the owner or a member
/// of the `pauser` role. If the contract is already paused, returns
/// `Err(AccessError::AlreadyPaused)`.
pub fn pause(env: &Env, caller: &Address) -> Result<(), AccessError> {
    let owner = get_owner(env)?;
    caller.require_auth();

    if *caller != owner && !roles::is_pauser(env, caller) {
        return Err(AccessError::Unauthorised);
    }

    if is_paused(env) {
        return Err(AccessError::AlreadyPaused);
    }

    env.storage().instance().set(&AcKey::Paused, &true);
    events::paused(env, caller);
    Ok(())
}

/// Unpauses the contract.
///
/// Only the owner may unpause. A pauser can stop the contract but cannot
/// restart it — this is a deliberate design choice. If the contract is not
/// paused, returns `Err(AccessError::NotPaused)`.
pub fn unpause(env: &Env, caller: &Address) -> Result<(), AccessError> {
    let owner = get_owner(env)?;
    caller.require_auth();

    if *caller != owner {
        return Err(AccessError::Unauthorised);
    }

    if !is_paused(env) {
        return Err(AccessError::NotPaused);
    }

    env.storage().instance().set(&AcKey::Paused, &false);
    events::unpaused(env, caller);
    Ok(())
}
