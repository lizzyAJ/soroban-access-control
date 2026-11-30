use soroban_sdk::{Address, Env, Symbol};

use crate::errors::AccessError;
use crate::events;
use crate::keys::AcKey;

/// Persistent storage TTL settings for role entries.
///
/// These values are in ledgers. One ledger is roughly 5 seconds on Stellar.
/// `ROLE_TTL_THRESHOLD` is the minimum remaining TTL below which a bump is
/// applied; `ROLE_TTL_EXTEND_TO` is the target TTL after a bump.
///
/// These are operational defaults. Any party can call `bump_role` to extend a
/// role entry before it nears expiry.
pub const ROLE_TTL_THRESHOLD: u32 = 100_800; // ~7 days
pub const ROLE_TTL_EXTEND_TO: u32 = 2_073_600; // ~1 year

fn get_owner(env: &Env) -> Result<Address, AccessError> {
    env.storage()
        .instance()
        .get::<_, Address>(&AcKey::Owner)
        .ok_or(AccessError::NotInitialised)
}

/// Returns `true` if `account` is the current owner.
fn is_owner(env: &Env, account: &Address) -> bool {
    env.storage()
        .instance()
        .get::<_, Address>(&AcKey::Owner)
        .map(|o| o == *account)
        .unwrap_or(false)
}

/// Returns `true` if `account` holds `role`.
///
/// This is a pure read with no side effects.
///
/// # Example
///
/// ```ignore
/// let operator = Symbol::new(&env, "operator");
/// if has_role(&env, &operator, &caller) {
///     // caller is an operator
/// }
/// ```
pub fn has_role(env: &Env, role: &Symbol, account: &Address) -> bool {
    env.storage()
        .persistent()
        .get::<_, bool>(&AcKey::RoleMember(role.clone(), account.clone()))
        .unwrap_or(false)
}

/// Requires that `account` has authorised this call and holds `role`.
///
/// Note: the owner does **not** implicitly satisfy this check. The host
/// contract decides whether the owner may also act in a given function.
///
/// Returns `Err(AccessError::MissingRole)` if the account lacks the role.
/// Returns `Err(AccessError::NotInitialised)` if the library is not set up.
pub fn require_role(env: &Env, account: &Address, role: &Symbol) -> Result<(), AccessError> {
    // Ensure the library is initialised.
    get_owner(env)?;
    account.require_auth();
    if !has_role(env, role, account) {
        return Err(AccessError::MissingRole);
    }
    Ok(())
}

/// Grants `role` to `account`.
///
/// `caller` must have authorised this call. `caller` must be either the owner
/// or a member of `role`'s admin role (if one is set).
///
/// Granting a role that is already held has no effect on membership but still
/// uses the idempotency check; the count is not incremented twice.
pub fn grant_role(
    env: &Env,
    caller: &Address,
    role: &Symbol,
    account: &Address,
) -> Result<(), AccessError> {
    get_owner(env)?;
    caller.require_auth();
    require_grant_authority(env, caller, role)?;

    let key = AcKey::RoleMember(role.clone(), account.clone());
    let already_has = env
        .storage()
        .persistent()
        .get::<_, bool>(&key)
        .unwrap_or(false);

    if !already_has {
        env.storage().persistent().set(&key, &true);
        env.storage()
            .persistent()
            .extend_ttl(&key, ROLE_TTL_THRESHOLD, ROLE_TTL_EXTEND_TO);
        increment_count(env, role);
    }

    events::role_granted(env, role, account, caller);
    Ok(())
}

/// Revokes `role` from `account`.
///
/// `caller` must have authorised this call and must be either the owner or a
/// member of `role`'s admin role. Revoking a role that is not held does not
/// change the count.
pub fn revoke_role(
    env: &Env,
    caller: &Address,
    role: &Symbol,
    account: &Address,
) -> Result<(), AccessError> {
    get_owner(env)?;
    caller.require_auth();
    require_grant_authority(env, caller, role)?;

    let key = AcKey::RoleMember(role.clone(), account.clone());
    let had_role = env
        .storage()
        .persistent()
        .get::<_, bool>(&key)
        .unwrap_or(false);

    if had_role {
        env.storage().persistent().remove(&key);
        decrement_count(env, role);
    }

    events::role_revoked(env, role, account, caller);
    Ok(())
}

/// Allows `account` to remove itself from `role`.
///
/// `account` must authorise the call. The owner may also renounce a role they
/// personally hold (renounce only removes the role membership; it does not
/// affect ownership).
pub fn renounce_role(env: &Env, account: &Address, role: &Symbol) -> Result<(), AccessError> {
    get_owner(env)?;
    account.require_auth();

    let key = AcKey::RoleMember(role.clone(), account.clone());
    let had_role = env
        .storage()
        .persistent()
        .get::<_, bool>(&key)
        .unwrap_or(false);

    if had_role {
        env.storage().persistent().remove(&key);
        decrement_count(env, role);
    }

    events::role_renounced(env, role, account);
    Ok(())
}

/// Sets the admin role for `role` to `admin_role`.
///
/// Only the owner may call this. After this call, members of `admin_role` can
/// grant and revoke `role`.
pub fn set_role_admin(
    env: &Env,
    caller: &Address,
    role: &Symbol,
    admin_role: &Symbol,
) -> Result<(), AccessError> {
    let owner = get_owner(env)?;
    caller.require_auth();
    if *caller != owner {
        return Err(AccessError::Unauthorised);
    }

    env.storage()
        .persistent()
        .set(&AcKey::RoleAdminOf(role.clone()), admin_role);

    events::role_admin_set(env, role, admin_role);
    Ok(())
}

/// Extends the TTL of an existing role entry.
///
/// Anyone can call this to prevent a persistent role entry from expiring.
/// If `account` does not currently hold `role`, this returns
/// `Err(AccessError::RoleNotFound)` and does not create any entry.
pub fn bump_role(env: &Env, role: &Symbol, account: &Address) -> Result<(), AccessError> {
    get_owner(env)?;
    let key = AcKey::RoleMember(role.clone(), account.clone());
    let has = env
        .storage()
        .persistent()
        .get::<_, bool>(&key)
        .unwrap_or(false);

    if !has {
        return Err(AccessError::RoleNotFound);
    }

    env.storage()
        .persistent()
        .extend_ttl(&key, ROLE_TTL_THRESHOLD, ROLE_TTL_EXTEND_TO);
    Ok(())
}

/// Returns the number of accounts that currently hold `role`.
pub fn role_member_count(env: &Env, role: &Symbol) -> u32 {
    env.storage()
        .persistent()
        .get::<_, u32>(&AcKey::RoleCount(role.clone()))
        .unwrap_or(0)
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/// Checks whether `caller` has authority to grant/revoke `role`.
///
/// Authority is granted if `caller` is the owner, or if a role admin has been
/// set for `role` and `caller` holds that admin role.
fn require_grant_authority(env: &Env, caller: &Address, role: &Symbol) -> Result<(), AccessError> {
    if is_owner(env, caller) {
        return Ok(());
    }
    // Check if there's an admin role set for this role.
    let admin_role = env
        .storage()
        .persistent()
        .get::<_, Symbol>(&AcKey::RoleAdminOf(role.clone()));

    match admin_role {
        Some(ar) if has_role(env, &ar, caller) => Ok(()),
        _ => Err(AccessError::Unauthorised),
    }
}

fn increment_count(env: &Env, role: &Symbol) {
    let key = AcKey::RoleCount(role.clone());
    let count: u32 = env.storage().persistent().get(&key).unwrap_or(0);
    let new_count = count.saturating_add(1);
    env.storage().persistent().set(&key, &new_count);
    // Also bump the count key TTL alongside the member entry.
    env.storage()
        .persistent()
        .extend_ttl(&key, ROLE_TTL_THRESHOLD, ROLE_TTL_EXTEND_TO);
}

fn decrement_count(env: &Env, role: &Symbol) {
    let key = AcKey::RoleCount(role.clone());
    let count: u32 = env.storage().persistent().get(&key).unwrap_or(0);
    let new_count = count.saturating_sub(1);
    env.storage().persistent().set(&key, &new_count);
}

/// Returns the name of the built-in `pauser` role.
pub fn pauser_role(env: &Env) -> Symbol {
    Symbol::new(env, "pauser")
}

/// Convenience: is `account` a pauser (holds the `pauser` role)?
pub fn is_pauser(env: &Env, account: &Address) -> bool {
    has_role(env, &pauser_role(env), account)
}
