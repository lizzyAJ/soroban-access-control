//! Compile test for the README integration example.
//!
//! This file proves that the 20-line example in README.md compiles against the
//! real library. If the API changes in a way that breaks the example, this
//! test will fail and the README must be updated.

#![cfg(test)]

use soroban_access_control as ac;
use soroban_sdk::{contract, contractimpl, symbol_short, Address, Env};

// The contract below is copied from the README "Using it in your contract"
// section. Keep it in sync with the README.

#[contract]
pub struct MyContract;

#[contractimpl]
impl MyContract {
    pub fn init(env: Env, owner: Address) -> Result<(), ac::AccessError> {
        ac::init(&env, &owner)
    }

    // Only an `operator` may call this, and only while the contract is not paused.
    pub fn set_fee(env: Env, caller: Address, _fee: u32) -> Result<(), ac::AccessError> {
        ac::require_not_paused(&env)?;
        ac::require_role(&env, &caller, &symbol_short!("operator"))?;
        // ... your own logic here ...
        Ok(())
    }

    pub fn pause(env: Env, caller: Address) -> Result<(), ac::AccessError> {
        ac::pause(&env, &caller)
    }
}

// A minimal test that instantiates the contract, ensuring it works end-to-end.
#[test]
fn test_readme_example_compiles_and_works() {
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::{testutils::MockAuth, testutils::MockAuthInvoke, IntoVal};

    let env = soroban_sdk::Env::default();
    let contract_id = env.register(MyContract, ());
    let client = MyContractClient::new(&env, &contract_id);

    let owner = Address::generate(&env);
    let operator = Address::generate(&env);

    // init
    client.mock_all_auths().init(&owner);

    // grant operator role (via owner)
    use soroban_access_control as ac2;
    // We call through the demo client using mock_all_auths for simplicity in
    // this compile-check test; the auth discipline tests are in test.rs.
    // Here we just verify that the example contract's functions work.

    // pause (by owner — in the README example the owner can call pause because
    // pause delegates to ac::pause which allows owner)
    client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "pause",
                args: (owner.clone(),).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .pause(&owner);

    // set_fee while paused must fail
    let result = client.mock_all_auths().try_set_fee(&operator, &100u32);
    assert_eq!(
        result,
        Err(Ok(ac2::AccessError::Paused)),
        "set_fee should fail while paused"
    );
}
