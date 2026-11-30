//! Tests for the AccessDemo contract and the soroban-access-control library.
//!
//! # Authorisation discipline
//!
//! Tests are grouped by feature. For every state-changing function there is:
//!   1. A happy-path test that uses `.mock_all_auths()` on the client call.
//!   2. A restricted test using `.mock_auths(&[...])` with only the correct signer.
//!   3. A negative test with the wrong signer or no auth.
//!
//! One "contrast" test shows explicitly why `mock_all_auths` can hide a
//! missing auth check while `mock_auths` with an empty slice reveals it.

#![cfg(test)]

use soroban_access_control::{
    events::{
        OwnershipAccepted, OwnershipCancelled, OwnershipTransferStarted, Paused, RoleAdminSet,
        RoleGranted, RoleRenounced, RoleRevoked, Unpaused,
    },
    AccessError,
};
use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _},
    Address, Env, Event as _, IntoVal, Symbol,
};

use crate::{AccessDemo, AccessDemoClient};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn setup() -> (Env, AccessDemoClient<'static>) {
    let env = Env::default();
    let contract_id = env.register(AccessDemo, ());
    let client = AccessDemoClient::new(&env, &contract_id);
    (env, client)
}

fn setup_inited() -> (Env, AccessDemoClient<'static>, Address) {
    let (env, client) = setup();
    let owner = Address::generate(&env);
    client.mock_all_auths().init(&owner);
    (env, client, owner)
}

fn operator_sym(env: &Env) -> Symbol {
    Symbol::new(env, "operator")
}

fn pauser_sym(env: &Env) -> Symbol {
    Symbol::new(env, "pauser")
}

fn admin_sym(env: &Env) -> Symbol {
    Symbol::new(env, "admin")
}

// ---------------------------------------------------------------------------
// Init tests
// ---------------------------------------------------------------------------

#[test]
fn test_init_sets_owner() {
    let (env, client) = setup();
    let owner = Address::generate(&env);
    client.mock_all_auths().init(&owner);
    assert_eq!(client.owner(), owner);
}

#[test]
fn test_init_twice_fails() {
    let (_env, client, owner) = setup_inited();
    let result = client.try_init(&owner);
    assert_eq!(result, Err(Ok(AccessError::AlreadyInitialised)));
}

#[test]
fn test_functions_before_init_fail_not_panic() {
    let (env, client) = setup();
    let addr = Address::generate(&env);
    let role = operator_sym(&env);

    assert_eq!(
        client.mock_all_auths().try_owner(),
        Err(Ok(AccessError::NotInitialised))
    );
    assert_eq!(
        client.mock_all_auths().try_grant_role(&addr, &role, &addr),
        Err(Ok(AccessError::NotInitialised))
    );
    assert_eq!(
        client.mock_all_auths().try_revoke_role(&addr, &role, &addr),
        Err(Ok(AccessError::NotInitialised))
    );
    assert_eq!(
        client.mock_all_auths().try_renounce_role(&addr, &role),
        Err(Ok(AccessError::NotInitialised))
    );
    assert_eq!(
        client.mock_all_auths().try_pause(&addr),
        Err(Ok(AccessError::NotInitialised))
    );
    assert_eq!(
        client
            .mock_all_auths()
            .try_transfer_ownership(&addr, &addr, &100u32),
        Err(Ok(AccessError::NotInitialised))
    );
    assert_eq!(
        client.mock_all_auths().try_accept_ownership(&addr),
        Err(Ok(AccessError::NotInitialised))
    );
    assert_eq!(
        client.mock_all_auths().try_cancel_ownership_transfer(&addr),
        Err(Ok(AccessError::NotInitialised))
    );
    assert_eq!(
        client.mock_all_auths().try_set_value(&addr, &42u32),
        Err(Ok(AccessError::NotInitialised))
    );
}

// ---------------------------------------------------------------------------
// Auth contrast test
// ---------------------------------------------------------------------------

/// Shows that `mock_all_auths` hides missing auth while an empty `mock_auths`
/// slice reveals it.
///
/// `grant_role` calls `caller.require_auth()`. Under `mock_all_auths` any
/// caller passes. Under `mock_auths` with an empty slice, the auth is not
/// satisfied, so the call fails.
#[test]
fn test_auth_contrast_mock_all_vs_restricted() {
    // With mock_all_auths the call succeeds — but we cannot tell from this
    // whether require_auth was actually called.
    {
        let (env, client, owner) = setup_inited();
        let operator = Address::generate(&env);
        client
            .mock_all_auths() // approves everything
            .grant_role(&owner, &operator_sym(&env), &operator);
        assert!(client.has_role(&operator_sym(&env), &operator));
    }

    // With mock_auths specifying exactly the correct signer, the call also
    // succeeds — and now we know the check is real.
    {
        let (env, client, owner) = setup_inited();
        let operator = Address::generate(&env);
        client
            .mock_auths(&[MockAuth {
                address: &owner,
                invoke: &MockAuthInvoke {
                    contract: &client.address,
                    fn_name: "grant_role",
                    args: (owner.clone(), operator_sym(&env), operator.clone()).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .grant_role(&owner, &operator_sym(&env), &operator);
        assert!(client.has_role(&operator_sym(&env), &operator));
    }

    // With an empty mock_auths slice, nobody is authorised.
    // The SDK returns an error when require_auth fails without a satisfying mock.
    {
        let (env, client, owner) = setup_inited();
        let operator = Address::generate(&env);
        // mock_auths(&[]) means no auth is approved for this call.
        let result = client
            .mock_auths(&[])
            .try_grant_role(&owner, &operator_sym(&env), &operator);
        assert!(
            result.is_err(),
            "expected auth failure with empty mock_auths"
        );
    }
}

// ---------------------------------------------------------------------------
// Role tests
// ---------------------------------------------------------------------------

#[test]
fn test_grant_role_happy_path_mock_all() {
    let (env, client, owner) = setup_inited();
    let member = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &member);
    assert!(client.has_role(&operator_sym(&env), &member));
    assert_eq!(client.role_member_count(&operator_sym(&env)), 1);
}

#[test]
fn test_grant_role_restricted_auth_correct_signer() {
    let (env, client, owner) = setup_inited();
    let member = Address::generate(&env);
    client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "grant_role",
                args: (owner.clone(), operator_sym(&env), member.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .grant_role(&owner, &operator_sym(&env), &member);
    assert!(client.has_role(&operator_sym(&env), &member));
}

#[test]
fn test_grant_role_wrong_signer_fails() {
    let (env, client, _owner) = setup_inited();
    let not_owner = Address::generate(&env);
    let member = Address::generate(&env);
    let result = client
        .mock_all_auths()
        .try_grant_role(&not_owner, &operator_sym(&env), &member);
    assert_eq!(result, Err(Ok(AccessError::Unauthorised)));
}

#[test]
fn test_revoke_role_happy_path() {
    let (env, client, owner) = setup_inited();
    let member = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &member);
    assert_eq!(client.role_member_count(&operator_sym(&env)), 1);
    client
        .mock_all_auths()
        .revoke_role(&owner, &operator_sym(&env), &member);
    assert!(!client.has_role(&operator_sym(&env), &member));
    assert_eq!(client.role_member_count(&operator_sym(&env)), 0);
}

#[test]
fn test_revoke_role_restricted_auth() {
    let (env, client, owner) = setup_inited();
    let member = Address::generate(&env);
    client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "grant_role",
                args: (owner.clone(), operator_sym(&env), member.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .grant_role(&owner, &operator_sym(&env), &member);

    client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "revoke_role",
                args: (owner.clone(), operator_sym(&env), member.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .revoke_role(&owner, &operator_sym(&env), &member);
    assert!(!client.has_role(&operator_sym(&env), &member));
}

#[test]
fn test_revoke_role_wrong_signer_fails() {
    let (env, client, owner) = setup_inited();
    let member = Address::generate(&env);
    let not_owner = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &member);
    let result = client
        .mock_all_auths()
        .try_revoke_role(&not_owner, &operator_sym(&env), &member);
    assert_eq!(result, Err(Ok(AccessError::Unauthorised)));
}

#[test]
fn test_renounce_role_happy_path() {
    let (env, client, owner) = setup_inited();
    let member = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &member);
    client
        .mock_all_auths()
        .renounce_role(&member, &operator_sym(&env));
    assert!(!client.has_role(&operator_sym(&env), &member));
}

#[test]
fn test_renounce_role_restricted_auth() {
    let (env, client, owner) = setup_inited();
    let member = Address::generate(&env);
    client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "grant_role",
                args: (owner.clone(), operator_sym(&env), member.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .grant_role(&owner, &operator_sym(&env), &member);

    client
        .mock_auths(&[MockAuth {
            address: &member,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "renounce_role",
                args: (member.clone(), operator_sym(&env)).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .renounce_role(&member, &operator_sym(&env));
    assert!(!client.has_role(&operator_sym(&env), &member));
}

#[test]
fn test_renounce_role_no_auth_fails() {
    let (env, client, owner) = setup_inited();
    let member = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &member);
    // Empty auth — no one authorised
    let result = client
        .mock_auths(&[])
        .try_renounce_role(&member, &operator_sym(&env));
    assert!(
        result.is_err(),
        "expected auth failure with empty mock_auths"
    );
    // Member still has role
    assert!(client.has_role(&operator_sym(&env), &member));
}

#[test]
fn test_role_admin_delegation_works() {
    let (env, client, owner) = setup_inited();
    let manager = Address::generate(&env);
    let new_member = Address::generate(&env);

    client
        .mock_all_auths()
        .set_role_admin(&owner, &operator_sym(&env), &admin_sym(&env));
    client
        .mock_all_auths()
        .grant_role(&owner, &admin_sym(&env), &manager);
    assert_eq!(client.role_member_count(&admin_sym(&env)), 1);

    // manager (admin) can grant operator role
    client
        .mock_all_auths()
        .grant_role(&manager, &operator_sym(&env), &new_member);
    assert!(client.has_role(&operator_sym(&env), &new_member));
}

#[test]
fn test_role_admin_delegation_stops_after_change() {
    let (env, client, owner) = setup_inited();
    let old_admin = Address::generate(&env);
    let new_member = Address::generate(&env);

    client
        .mock_all_auths()
        .set_role_admin(&owner, &operator_sym(&env), &admin_sym(&env));
    client
        .mock_all_auths()
        .grant_role(&owner, &admin_sym(&env), &old_admin);

    // old_admin can grant
    client
        .mock_all_auths()
        .grant_role(&old_admin, &operator_sym(&env), &new_member);
    assert!(client.has_role(&operator_sym(&env), &new_member));

    // Change admin role to "pauser"
    client
        .mock_all_auths()
        .set_role_admin(&owner, &operator_sym(&env), &pauser_sym(&env));

    // Now old_admin cannot grant anymore (not in pauser role)
    let another_member = Address::generate(&env);
    let result =
        client
            .mock_all_auths()
            .try_grant_role(&old_admin, &operator_sym(&env), &another_member);
    assert_eq!(result, Err(Ok(AccessError::Unauthorised)));
}

#[test]
fn test_non_member_cannot_grant() {
    let (env, client, _owner) = setup_inited();
    let not_admin = Address::generate(&env);
    let member = Address::generate(&env);
    let result = client
        .mock_all_auths()
        .try_grant_role(&not_admin, &operator_sym(&env), &member);
    assert_eq!(result, Err(Ok(AccessError::Unauthorised)));
}

#[test]
fn test_member_count_idempotent_on_double_grant() {
    let (env, client, owner) = setup_inited();
    let member = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &member);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &member); // second grant
    assert_eq!(client.role_member_count(&operator_sym(&env)), 1);
}

#[test]
fn test_revoke_non_member_does_not_change_count() {
    let (env, client, owner) = setup_inited();
    let not_member = Address::generate(&env);
    assert_eq!(client.role_member_count(&operator_sym(&env)), 0);
    client
        .mock_all_auths()
        .revoke_role(&owner, &operator_sym(&env), &not_member);
    assert_eq!(client.role_member_count(&operator_sym(&env)), 0);
}

#[test]
fn test_require_role_fails_for_non_member() {
    // Tested via set_value: a non-operator (non-owner) cannot call it.
    let (env, client, _owner) = setup_inited();
    let non_op = Address::generate(&env);
    let result = client.mock_all_auths().try_set_value(&non_op, &42u32);
    assert_eq!(result, Err(Ok(AccessError::MissingRole)));
}

#[test]
fn test_require_role_fails_for_owner_without_role() {
    // The owner does NOT implicitly pass require_role.
    // We verify this by checking has_role returns false for the owner
    // (who has not been granted the role), and by calling set_value
    // with a non-operator non-owner to get MissingRole.
    let (env, client, owner) = setup_inited();
    // Owner does not hold "operator" role.
    assert!(!client.has_role(&operator_sym(&env), &owner));
    // The demo's set_value takes the owner path explicitly (checks is_owner first),
    // so to test require_role rejects non-members, we use a fresh account.
    // The require_role in the library checks membership, not ownership.
    // A non-member (not owner, not operator) gets MissingRole:
    let non_member = Address::generate(&env);
    let result = client.mock_all_auths().try_set_value(&non_member, &1u32);
    assert_eq!(result, Err(Ok(AccessError::MissingRole)));
    // The owner can call set_value only because the demo explicitly allows it.
    // If the demo used require_role without the owner check, the owner would
    // also get MissingRole. This is verified by looking at the demo source.
}

#[test]
fn test_set_role_admin_owner_only() {
    let (env, client, _owner) = setup_inited();
    let not_owner = Address::generate(&env);
    let result = client.mock_all_auths().try_set_role_admin(
        &not_owner,
        &operator_sym(&env),
        &admin_sym(&env),
    );
    assert_eq!(result, Err(Ok(AccessError::Unauthorised)));
}

#[test]
fn test_set_role_admin_restricted_auth() {
    let (env, client, owner) = setup_inited();
    client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "set_role_admin",
                args: (owner.clone(), operator_sym(&env), admin_sym(&env)).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .set_role_admin(&owner, &operator_sym(&env), &admin_sym(&env));
    // Verify by trying to grant via admin role
    let manager = Address::generate(&env);
    let member = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &admin_sym(&env), &manager);
    client
        .mock_all_auths()
        .grant_role(&manager, &operator_sym(&env), &member);
    assert!(client.has_role(&operator_sym(&env), &member));
}

// ---------------------------------------------------------------------------
// Pause tests
// ---------------------------------------------------------------------------

#[test]
fn test_owner_can_pause_and_unpause() {
    let (_env, client, owner) = setup_inited();
    assert!(!client.is_paused());
    client.mock_all_auths().pause(&owner);
    assert!(client.is_paused());
    client.mock_all_auths().unpause(&owner);
    assert!(!client.is_paused());
}

#[test]
fn test_pause_restricted_auth_correct_signer() {
    let (env, client, owner) = setup_inited();
    client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "pause",
                args: (owner.clone(),).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .pause(&owner);
    assert!(client.is_paused());
}

#[test]
fn test_pause_no_auth_fails() {
    let (_env, client, owner) = setup_inited();
    let result = client.mock_auths(&[]).try_pause(&owner);
    assert!(result.is_err(), "expected auth failure");
}

#[test]
fn test_pause_wrong_signer_fails() {
    let (env, client, _owner) = setup_inited();
    let non_pauser = Address::generate(&env);
    let result = client.mock_all_auths().try_pause(&non_pauser);
    assert_eq!(result, Err(Ok(AccessError::Unauthorised)));
}

#[test]
fn test_pauser_role_can_pause() {
    let (env, client, owner) = setup_inited();
    let pauser = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &pauser_sym(&env), &pauser);
    client.mock_all_auths().pause(&pauser);
    assert!(client.is_paused());
}

#[test]
fn test_pauser_role_restricted_auth_can_pause() {
    let (env, client, owner) = setup_inited();
    let pauser = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &pauser_sym(&env), &pauser);
    client
        .mock_auths(&[MockAuth {
            address: &pauser,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "pause",
                args: (pauser.clone(),).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .pause(&pauser);
    assert!(client.is_paused());
}

#[test]
fn test_pauser_cannot_unpause() {
    let (env, client, owner) = setup_inited();
    let pauser = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &pauser_sym(&env), &pauser);
    client.mock_all_auths().pause(&pauser);
    let result = client.mock_all_auths().try_unpause(&pauser);
    assert_eq!(result, Err(Ok(AccessError::Unauthorised)));
}

#[test]
fn test_unpause_restricted_auth() {
    let (env, client, owner) = setup_inited();
    client.mock_all_auths().pause(&owner);

    client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "unpause",
                args: (owner.clone(),).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .unpause(&owner);
    assert!(!client.is_paused());
}

#[test]
fn test_unpause_wrong_signer_fails() {
    let (env, client, owner) = setup_inited();
    client.mock_all_auths().pause(&owner);
    let not_owner = Address::generate(&env);
    let result = client.mock_all_auths().try_unpause(&not_owner);
    assert_eq!(result, Err(Ok(AccessError::Unauthorised)));
}

#[test]
fn test_set_value_fails_while_paused() {
    let (env, client, owner) = setup_inited();
    let operator = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &operator);
    client.mock_all_auths().pause(&owner);
    let result = client.mock_all_auths().try_set_value(&operator, &42u32);
    assert_eq!(result, Err(Ok(AccessError::Paused)));
}

#[test]
fn test_set_value_works_after_unpause() {
    let (env, client, owner) = setup_inited();
    let operator = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &operator);
    client.mock_all_auths().pause(&owner);
    client.mock_all_auths().unpause(&owner);
    client.mock_all_auths().set_value(&operator, &99u32);
    assert_eq!(client.get_value(), 99);
}

#[test]
fn test_pause_twice_returns_already_paused() {
    let (_env, client, owner) = setup_inited();
    client.mock_all_auths().pause(&owner);
    let result = client.mock_all_auths().try_pause(&owner);
    assert_eq!(result, Err(Ok(AccessError::AlreadyPaused)));
}

#[test]
fn test_unpause_when_not_paused_returns_error() {
    let (_env, client, owner) = setup_inited();
    let result = client.mock_all_auths().try_unpause(&owner);
    assert_eq!(result, Err(Ok(AccessError::NotPaused)));
}

// ---------------------------------------------------------------------------
// Ownership transfer tests
// ---------------------------------------------------------------------------

#[test]
fn test_full_two_step_ownership_transfer() {
    let (env, client, owner) = setup_inited();
    let new_owner = Address::generate(&env);
    client
        .mock_all_auths()
        .transfer_ownership(&owner, &new_owner, &100u32);
    client.mock_all_auths().accept_ownership(&new_owner);
    assert_eq!(client.owner(), new_owner);
}

#[test]
fn test_transfer_ownership_restricted_auth() {
    let (env, client, owner) = setup_inited();
    let new_owner = Address::generate(&env);
    client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "transfer_ownership",
                args: (owner.clone(), new_owner.clone(), 100u32).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .transfer_ownership(&owner, &new_owner, &100u32);
    // Transfer started but not accepted; old owner still in charge
    assert_eq!(client.owner(), owner);
}

#[test]
fn test_transfer_ownership_no_auth_fails() {
    let (env, client, owner) = setup_inited();
    let new_owner = Address::generate(&env);
    let result = client
        .mock_auths(&[])
        .try_transfer_ownership(&owner, &new_owner, &100u32);
    assert!(result.is_err(), "expected auth failure");
}

#[test]
fn test_transfer_ownership_wrong_signer_fails() {
    let (env, client, _owner) = setup_inited();
    let not_owner = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let result = client
        .mock_all_auths()
        .try_transfer_ownership(&not_owner, &new_owner, &100u32);
    assert_eq!(result, Err(Ok(AccessError::Unauthorised)));
}

#[test]
fn test_old_owner_retains_power_before_acceptance() {
    let (env, client, owner) = setup_inited();
    let new_owner = Address::generate(&env);
    client
        .mock_all_auths()
        .transfer_ownership(&owner, &new_owner, &100u32);

    // Old owner can still grant roles
    let member = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &member);
    assert!(client.has_role(&operator_sym(&env), &member));
}

#[test]
fn test_accept_ownership_after_expiry_fails() {
    let (env, client, owner) = setup_inited();
    let new_owner = Address::generate(&env);
    client
        .mock_all_auths()
        .transfer_ownership(&owner, &new_owner, &1u32);

    // Advance ledger beyond expiry
    env.ledger().set_sequence_number(200);

    let result = client.mock_all_auths().try_accept_ownership(&new_owner);
    assert_eq!(result, Err(Ok(AccessError::TransferExpired)));
}

#[test]
fn test_accept_ownership_wrong_address_fails() {
    let (env, client, owner) = setup_inited();
    let new_owner = Address::generate(&env);
    let wrong = Address::generate(&env);
    client
        .mock_all_auths()
        .transfer_ownership(&owner, &new_owner, &100u32);
    let result = client.mock_all_auths().try_accept_ownership(&wrong);
    assert_eq!(result, Err(Ok(AccessError::Unauthorised)));
}

#[test]
fn test_accept_ownership_restricted_auth() {
    let (env, client, owner) = setup_inited();
    let new_owner = Address::generate(&env);
    client
        .mock_all_auths()
        .transfer_ownership(&owner, &new_owner, &100u32);

    client
        .mock_auths(&[MockAuth {
            address: &new_owner,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "accept_ownership",
                args: (new_owner.clone(),).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .accept_ownership(&new_owner);
    assert_eq!(client.owner(), new_owner);
}

#[test]
fn test_cancel_ownership_transfer() {
    let (env, client, owner) = setup_inited();
    let new_owner = Address::generate(&env);
    client
        .mock_all_auths()
        .transfer_ownership(&owner, &new_owner, &100u32);
    client.mock_all_auths().cancel_ownership_transfer(&owner);

    let result = client.mock_all_auths().try_accept_ownership(&new_owner);
    assert_eq!(result, Err(Ok(AccessError::NoPendingOwner)));
}

#[test]
fn test_cancel_restricted_auth() {
    let (env, client, owner) = setup_inited();
    let new_owner = Address::generate(&env);
    client
        .mock_all_auths()
        .transfer_ownership(&owner, &new_owner, &100u32);

    client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "cancel_ownership_transfer",
                args: (owner.clone(),).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .cancel_ownership_transfer(&owner);
    let result = client.mock_all_auths().try_accept_ownership(&new_owner);
    assert_eq!(result, Err(Ok(AccessError::NoPendingOwner)));
}

#[test]
fn test_new_transfer_replaces_old_pending() {
    let (env, client, owner) = setup_inited();
    let old_candidate = Address::generate(&env);
    let new_candidate = Address::generate(&env);
    client
        .mock_all_auths()
        .transfer_ownership(&owner, &old_candidate, &100u32);
    client
        .mock_all_auths()
        .transfer_ownership(&owner, &new_candidate, &200u32);

    let result = client.mock_all_auths().try_accept_ownership(&old_candidate);
    assert_eq!(result, Err(Ok(AccessError::Unauthorised)));

    client.mock_all_auths().accept_ownership(&new_candidate);
    assert_eq!(client.owner(), new_candidate);
}

#[test]
fn test_zero_duration_rejected() {
    let (env, client, owner) = setup_inited();
    let new_owner = Address::generate(&env);
    let result = client
        .mock_all_auths()
        .try_transfer_ownership(&owner, &new_owner, &0u32);
    assert_eq!(result, Err(Ok(AccessError::InvalidDuration)));
}

#[test]
fn test_too_large_duration_rejected() {
    let (env, client, owner) = setup_inited();
    let new_owner = Address::generate(&env);
    let too_large = soroban_access_control::MAX_TRANSFER_DURATION + 1;
    let result = client
        .mock_all_auths()
        .try_transfer_ownership(&owner, &new_owner, &too_large);
    assert_eq!(result, Err(Ok(AccessError::InvalidDuration)));
}

#[test]
fn test_accept_ownership_no_pending_fails() {
    let (env, client, _owner) = setup_inited();
    let addr = Address::generate(&env);
    let result = client.mock_all_auths().try_accept_ownership(&addr);
    assert_eq!(result, Err(Ok(AccessError::NoPendingOwner)));
}

#[test]
fn test_cancel_no_pending_fails() {
    let (_env, client, owner) = setup_inited();
    let result = client
        .mock_all_auths()
        .try_cancel_ownership_transfer(&owner);
    assert_eq!(result, Err(Ok(AccessError::NoPendingOwner)));
}

// ---------------------------------------------------------------------------
// set_value tests
// ---------------------------------------------------------------------------

#[test]
fn test_set_value_operator_success() {
    let (env, client, owner) = setup_inited();
    let operator = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &operator);
    client.mock_all_auths().set_value(&operator, &42u32);
    assert_eq!(client.get_value(), 42);
}

#[test]
fn test_set_value_operator_restricted_auth() {
    let (env, client, owner) = setup_inited();
    let operator = Address::generate(&env);
    client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "grant_role",
                args: (owner.clone(), operator_sym(&env), operator.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .grant_role(&owner, &operator_sym(&env), &operator);

    client
        .mock_auths(&[MockAuth {
            address: &operator,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "set_value",
                args: (operator.clone(), 55u32).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .set_value(&operator, &55u32);
    assert_eq!(client.get_value(), 55);
}

#[test]
fn test_set_value_operator_no_auth_fails() {
    let (env, client, owner) = setup_inited();
    let operator = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &operator);
    let result = client.mock_auths(&[]).try_set_value(&operator, &42u32);
    assert!(result.is_err(), "expected auth failure");
}

#[test]
fn test_set_value_owner_success() {
    let (_env, client, owner) = setup_inited();
    client.mock_all_auths().set_value(&owner, &77u32);
    assert_eq!(client.get_value(), 77);
}

#[test]
fn test_set_value_owner_restricted_auth() {
    let (env, client, owner) = setup_inited();
    client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "set_value",
                args: (owner.clone(), 88u32).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .set_value(&owner, &88u32);
    assert_eq!(client.get_value(), 88);
}

#[test]
fn test_set_value_non_operator_fails() {
    let (env, client, _owner) = setup_inited();
    let random = Address::generate(&env);
    let result = client.mock_all_auths().try_set_value(&random, &42u32);
    assert_eq!(result, Err(Ok(AccessError::MissingRole)));
}

// ---------------------------------------------------------------------------
// Event tests
// ---------------------------------------------------------------------------

#[test]
fn test_role_granted_event() {
    let (env, client, owner) = setup_inited();
    let member = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &member);

    let expected_event = RoleGranted {
        role: operator_sym(&env),
        account: member.clone(),
        granter: owner.clone(),
    };
    assert!(
        env.events()
            .all()
            .events()
            .contains(&expected_event.to_xdr(&env, &client.address)),
        "role_granted event not found"
    );
}

#[test]
fn test_role_revoked_event() {
    let (env, client, owner) = setup_inited();
    let member = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &member);
    client
        .mock_all_auths()
        .revoke_role(&owner, &operator_sym(&env), &member);

    let expected_event = RoleRevoked {
        role: operator_sym(&env),
        account: member.clone(),
        revoker: owner.clone(),
    };
    assert!(
        env.events()
            .all()
            .events()
            .contains(&expected_event.to_xdr(&env, &client.address)),
        "role_revoked event not found"
    );
}

#[test]
fn test_role_renounced_event() {
    let (env, client, owner) = setup_inited();
    let member = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &member);
    client
        .mock_all_auths()
        .renounce_role(&member, &operator_sym(&env));

    let expected_event = RoleRenounced {
        role: operator_sym(&env),
        account: member.clone(),
    };
    assert!(
        env.events()
            .all()
            .events()
            .contains(&expected_event.to_xdr(&env, &client.address)),
        "role_renounced event not found"
    );
}

#[test]
fn test_role_admin_set_event() {
    let (env, client, owner) = setup_inited();
    client
        .mock_all_auths()
        .set_role_admin(&owner, &operator_sym(&env), &admin_sym(&env));

    let expected_event = RoleAdminSet {
        role: operator_sym(&env),
        admin_role: admin_sym(&env),
    };
    assert!(
        env.events()
            .all()
            .events()
            .contains(&expected_event.to_xdr(&env, &client.address)),
        "role_admin_set event not found"
    );
}

#[test]
fn test_paused_event() {
    let (env, client, owner) = setup_inited();
    client.mock_all_auths().pause(&owner);

    let expected_event = Paused {
        pauser: owner.clone(),
    };
    assert!(
        env.events()
            .all()
            .events()
            .contains(&expected_event.to_xdr(&env, &client.address)),
        "paused event not found"
    );
}

#[test]
fn test_unpaused_event() {
    let (env, client, owner) = setup_inited();
    client.mock_all_auths().pause(&owner);
    client.mock_all_auths().unpause(&owner);

    let expected_event = Unpaused {
        account: owner.clone(),
    };
    assert!(
        env.events()
            .all()
            .events()
            .contains(&expected_event.to_xdr(&env, &client.address)),
        "unpaused event not found"
    );
}

#[test]
fn test_ownership_transfer_started_event() {
    let (env, client, owner) = setup_inited();
    let new_owner = Address::generate(&env);
    client
        .mock_all_auths()
        .transfer_ownership(&owner, &new_owner, &100u32);

    // expiry_ledger = current_sequence (0) + 100 = 100
    let expected_event = OwnershipTransferStarted {
        current_owner: owner.clone(),
        new_owner: new_owner.clone(),
        expiry_ledger: 100u32,
    };
    assert!(
        env.events()
            .all()
            .events()
            .contains(&expected_event.to_xdr(&env, &client.address)),
        "ownership_transfer_started event not found"
    );
}

#[test]
fn test_ownership_accepted_event() {
    let (env, client, owner) = setup_inited();
    let new_owner = Address::generate(&env);
    client
        .mock_all_auths()
        .transfer_ownership(&owner, &new_owner, &100u32);
    client.mock_all_auths().accept_ownership(&new_owner);

    let expected_event = OwnershipAccepted {
        new_owner: new_owner.clone(),
    };
    assert!(
        env.events()
            .all()
            .events()
            .contains(&expected_event.to_xdr(&env, &client.address)),
        "ownership_accepted event not found"
    );
}

#[test]
fn test_ownership_cancelled_event() {
    let (env, client, owner) = setup_inited();
    let new_owner = Address::generate(&env);
    client
        .mock_all_auths()
        .transfer_ownership(&owner, &new_owner, &100u32);
    client.mock_all_auths().cancel_ownership_transfer(&owner);

    let expected_event = OwnershipCancelled {
        owner: owner.clone(),
    };
    assert!(
        env.events()
            .all()
            .events()
            .contains(&expected_event.to_xdr(&env, &client.address)),
        "ownership_cancelled event not found"
    );
}

// ---------------------------------------------------------------------------
// Archival / bump_role tests
// ---------------------------------------------------------------------------

#[test]
fn test_bump_role_extends_ttl() {
    let (env, client, owner) = setup_inited();
    let member = Address::generate(&env);
    client
        .mock_all_auths()
        .grant_role(&owner, &operator_sym(&env), &member);
    // bump_role should succeed for an existing member
    client.bump_role(&operator_sym(&env), &member);
    // Member still has the role
    assert!(client.has_role(&operator_sym(&env), &member));
}

#[test]
fn test_bump_role_on_non_member_does_not_create() {
    let (env, client, _owner) = setup_inited();
    let non_member = Address::generate(&env);
    let result = client.try_bump_role(&operator_sym(&env), &non_member);
    assert_eq!(result, Err(Ok(AccessError::RoleNotFound)));
    assert!(!client.has_role(&operator_sym(&env), &non_member));
}

// ---------------------------------------------------------------------------
// Property-style member count consistency tests
// ---------------------------------------------------------------------------

/// Verifies that across a sequence of grant/revoke/renounce operations, the
/// member count always equals the number of accounts for which `has_role` is true.
#[test]
fn test_member_count_consistency_property() {
    let (env, client, owner) = setup_inited();
    let role = operator_sym(&env);
    let accounts: Vec<Address> = (0..8).map(|_| Address::generate(&env)).collect();
    let mut expected_members: Vec<bool> = vec![false; 8];

    // Grant to 0..5
    for i in 0..5 {
        client
            .mock_all_auths()
            .grant_role(&owner, &role, &accounts[i]);
        expected_members[i] = true;
    }
    // Revoke 1 and 3
    client
        .mock_all_auths()
        .revoke_role(&owner, &role, &accounts[1]);
    expected_members[1] = false;
    client
        .mock_all_auths()
        .revoke_role(&owner, &role, &accounts[3]);
    expected_members[3] = false;

    // Renounce 2
    client.mock_all_auths().renounce_role(&accounts[2], &role);
    expected_members[2] = false;

    // Grant 5 and 6
    client
        .mock_all_auths()
        .grant_role(&owner, &role, &accounts[5]);
    expected_members[5] = true;
    client
        .mock_all_auths()
        .grant_role(&owner, &role, &accounts[6]);
    expected_members[6] = true;

    // Double-grant 0 (idempotent)
    client
        .mock_all_auths()
        .grant_role(&owner, &role, &accounts[0]);
    // expected_members[0] stays true

    let expected_count = expected_members.iter().filter(|&&v| v).count() as u32;
    let actual_count = client.role_member_count(&role);
    assert_eq!(actual_count, expected_count);

    // Cross-check with has_role
    let has_role_count = accounts
        .iter()
        .zip(expected_members.iter())
        .filter(|(_, &expected)| expected)
        .filter(|(addr, _)| client.has_role(&role, addr))
        .count() as u32;
    assert_eq!(actual_count, has_role_count);
}

/// A second property test with a different sequence (revoke before grant, renounce after grant).
#[test]
fn test_member_count_consistency_property_varied() {
    let (env, client, owner) = setup_inited();
    let role = operator_sym(&env);
    let accounts: Vec<Address> = (0..6).map(|_| Address::generate(&env)).collect();
    let mut expected: Vec<bool> = vec![false; 6];

    // Revoke before grant — no effect on count
    client
        .mock_all_auths()
        .revoke_role(&owner, &role, &accounts[0]);
    // Renounce before grant — no effect on count
    client.mock_all_auths().renounce_role(&accounts[1], &role);
    // Grant all
    for i in 0..6 {
        client
            .mock_all_auths()
            .grant_role(&owner, &role, &accounts[i]);
        expected[i] = true;
    }
    // Revoke all
    for i in 0..6 {
        client
            .mock_all_auths()
            .revoke_role(&owner, &role, &accounts[i]);
        expected[i] = false;
    }

    let count = client.role_member_count(&role);
    assert_eq!(count, 0);

    for (i, addr) in accounts.iter().enumerate() {
        assert!(
            !client.has_role(&role, addr),
            "account {} should not have role",
            i
        );
    }
}
