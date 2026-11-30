use soroban_sdk::{contractevent, Address, Env, Symbol};

// ---------------------------------------------------------------------------
// Role events
// ---------------------------------------------------------------------------

/// Emitted when an account is granted a role.
///
/// Topics: `("ac_role_g", role, account)` — the first topic is the
/// struct-name-derived symbol `ac_role_g`.
/// Data: `{ granter: Address }`
#[contractevent(topics = ["ac_role_g"])]
pub struct RoleGranted {
    #[topic]
    pub role: Symbol,
    #[topic]
    pub account: Address,
    pub granter: Address,
}

/// Emitted when a role is revoked from an account.
///
/// Topics: `("ac_role_r", role, account)`
/// Data: `{ revoker: Address }`
#[contractevent(topics = ["ac_role_r"])]
pub struct RoleRevoked {
    #[topic]
    pub role: Symbol,
    #[topic]
    pub account: Address,
    pub revoker: Address,
}

/// Emitted when an account renounces a role.
///
/// Topics: `("ac_renoun", role, account)`
/// Data: `{}`  (no data fields)
#[contractevent(topics = ["ac_renoun"])]
pub struct RoleRenounced {
    #[topic]
    pub role: Symbol,
    #[topic]
    pub account: Address,
}

/// Emitted when the admin role for a role is changed.
///
/// Topics: `("ac_adm_s", role)`
/// Data: `{ admin_role: Symbol }`
#[contractevent(topics = ["ac_adm_s"])]
pub struct RoleAdminSet {
    #[topic]
    pub role: Symbol,
    pub admin_role: Symbol,
}

// ---------------------------------------------------------------------------
// Pause events
// ---------------------------------------------------------------------------

/// Emitted when the contract is paused.
///
/// Topics: `("ac_paused",)`
/// Data: `{ pauser: Address }`
#[contractevent(topics = ["ac_paused"])]
pub struct Paused {
    pub pauser: Address,
}

/// Emitted when the contract is unpaused.
///
/// Topics: `("ac_unpaus",)`
/// Data: `{ account: Address }`
#[contractevent(topics = ["ac_unpaus"])]
pub struct Unpaused {
    pub account: Address,
}

// ---------------------------------------------------------------------------
// Ownership events
// ---------------------------------------------------------------------------

/// Emitted when an ownership transfer is initiated.
///
/// Topics: `("ac_own_s",)`
/// Data: `{ current_owner: Address, new_owner: Address, expiry_ledger: u32 }`
#[contractevent(topics = ["ac_own_s"])]
pub struct OwnershipTransferStarted {
    pub current_owner: Address,
    pub new_owner: Address,
    pub expiry_ledger: u32,
}

/// Emitted when a new owner accepts the transfer.
///
/// Topics: `("ac_own_a",)`
/// Data: `{ new_owner: Address }`
#[contractevent(topics = ["ac_own_a"])]
pub struct OwnershipAccepted {
    pub new_owner: Address,
}

/// Emitted when the owner cancels a pending transfer.
///
/// Topics: `("ac_own_c",)`
/// Data: `{ owner: Address }`
#[contractevent(topics = ["ac_own_c"])]
pub struct OwnershipCancelled {
    pub owner: Address,
}

// ---------------------------------------------------------------------------
// Publish helpers
// ---------------------------------------------------------------------------

pub fn role_granted(env: &Env, role: &Symbol, account: &Address, granter: &Address) {
    RoleGranted {
        role: role.clone(),
        account: account.clone(),
        granter: granter.clone(),
    }
    .publish(env);
}

pub fn role_revoked(env: &Env, role: &Symbol, account: &Address, revoker: &Address) {
    RoleRevoked {
        role: role.clone(),
        account: account.clone(),
        revoker: revoker.clone(),
    }
    .publish(env);
}

pub fn role_renounced(env: &Env, role: &Symbol, account: &Address) {
    RoleRenounced {
        role: role.clone(),
        account: account.clone(),
    }
    .publish(env);
}

pub fn role_admin_set(env: &Env, role: &Symbol, admin_role: &Symbol) {
    RoleAdminSet {
        role: role.clone(),
        admin_role: admin_role.clone(),
    }
    .publish(env);
}

pub fn paused(env: &Env, pauser: &Address) {
    Paused {
        pauser: pauser.clone(),
    }
    .publish(env);
}

pub fn unpaused(env: &Env, account: &Address) {
    Unpaused {
        account: account.clone(),
    }
    .publish(env);
}

pub fn ownership_transfer_started(
    env: &Env,
    current_owner: &Address,
    new_owner: &Address,
    expiry_ledger: u32,
) {
    OwnershipTransferStarted {
        current_owner: current_owner.clone(),
        new_owner: new_owner.clone(),
        expiry_ledger,
    }
    .publish(env);
}

pub fn ownership_accepted(env: &Env, new_owner: &Address) {
    OwnershipAccepted {
        new_owner: new_owner.clone(),
    }
    .publish(env);
}

pub fn ownership_cancelled(env: &Env, owner: &Address) {
    OwnershipCancelled {
        owner: owner.clone(),
    }
    .publish(env);
}
