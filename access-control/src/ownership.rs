use soroban_sdk::{Address, Env};

use crate::errors::AccessError;
use crate::events;
use crate::keys::AcKey;

/// Maximum number of ledgers a pending ownership transfer may remain valid.
///
/// Roughly 1 year at 5 seconds per ledger.
pub const MAX_TRANSFER_DURATION: u32 = 6_307_200;

fn get_owner(env: &Env) -> Result<Address, AccessError> {
    env.storage()
        .instance()
        .get::<_, Address>(&AcKey::Owner)
        .ok_or(AccessError::NotInitialised)
}

/// Initiates a two-step ownership transfer to `new_owner`.
///
/// Only the current owner may call this. `valid_for_ledgers` must be at
/// least 1 and at most [`MAX_TRANSFER_DURATION`]. Starting a new transfer
/// replaces any existing pending one.
///
/// The pending owner must call [`accept_ownership`] before the expiry ledger.
pub fn transfer_ownership(
    env: &Env,
    caller: &Address,
    new_owner: &Address,
    valid_for_ledgers: u32,
) -> Result<(), AccessError> {
    let owner = get_owner(env)?;
    caller.require_auth();

    if *caller != owner {
        return Err(AccessError::Unauthorised);
    }

    if valid_for_ledgers == 0 || valid_for_ledgers > MAX_TRANSFER_DURATION {
        return Err(AccessError::InvalidDuration);
    }

    let expiry = env
        .ledger()
        .sequence()
        .checked_add(valid_for_ledgers)
        .ok_or(AccessError::InvalidDuration)?;

    env.storage()
        .instance()
        .set(&AcKey::PendingOwner, new_owner);
    env.storage().instance().set(&AcKey::PendingExpiry, &expiry);

    events::ownership_transfer_started(env, &owner, new_owner, expiry);
    Ok(())
}

/// Accepts a pending ownership transfer.
///
/// The pending owner must authorise this call. It must be called before the
/// expiry ledger set in [`transfer_ownership`]. After acceptance the caller
/// becomes the new owner and the pending transfer is cleared.
pub fn accept_ownership(env: &Env, caller: &Address) -> Result<(), AccessError> {
    // Ensure library is initialised.
    get_owner(env)?;
    caller.require_auth();

    let pending: Address = env
        .storage()
        .instance()
        .get(&AcKey::PendingOwner)
        .ok_or(AccessError::NoPendingOwner)?;

    if *caller != pending {
        return Err(AccessError::Unauthorised);
    }

    let expiry: u32 = env
        .storage()
        .instance()
        .get(&AcKey::PendingExpiry)
        .ok_or(AccessError::NoPendingOwner)?;

    if env.ledger().sequence() > expiry {
        return Err(AccessError::TransferExpired);
    }

    env.storage().instance().set(&AcKey::Owner, &pending);
    env.storage().instance().remove(&AcKey::PendingOwner);
    env.storage().instance().remove(&AcKey::PendingExpiry);

    events::ownership_accepted(env, &pending);
    Ok(())
}

/// Cancels a pending ownership transfer.
///
/// Only the current owner may call this. Returns `Err(AccessError::NoPendingOwner)`
/// if there is no pending transfer.
pub fn cancel_ownership_transfer(env: &Env, caller: &Address) -> Result<(), AccessError> {
    let owner = get_owner(env)?;
    caller.require_auth();

    if *caller != owner {
        return Err(AccessError::Unauthorised);
    }

    if env
        .storage()
        .instance()
        .get::<_, Address>(&AcKey::PendingOwner)
        .is_none()
    {
        return Err(AccessError::NoPendingOwner);
    }

    env.storage().instance().remove(&AcKey::PendingOwner);
    env.storage().instance().remove(&AcKey::PendingExpiry);

    events::ownership_cancelled(env, &owner);
    Ok(())
}
