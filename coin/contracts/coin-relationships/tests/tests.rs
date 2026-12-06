//! Integration tests for the Coin relationship contract.
//!
//! These run the real Wasm module off-chain. Each test states one property that
//! the pitch depends on, so a failure here is a failure of the claim, not just
//! of the code.
//!
//! Run with:
//! ```text
//! cargo concordium build --out concordium-out/module.wasm.v1 --schema-embed
//! cargo test
//! ```

use coin_relationships::*;
use concordium_smart_contract_testing::*;
// Explicit imports shadow the glob above; both crates share one
// `concordium-contracts-common`, so these are the contract's own types.
use concordium_std::{Deserial, HashSha2256, Serial};

const OWNER: AccountAddress = AccountAddress([1u8; 32]);
const AGENT: AccountAddress = AccountAddress([2u8; 32]);
const SHOP: AccountAddress = AccountAddress([3u8; 32]);
const FACILITATOR: AccountAddress = AccountAddress([4u8; 32]);
/// Nobody in particular. Stands in for "any other key on the internet".
const STRANGER: AccountAddress = AccountAddress([5u8; 32]);

const SIGNER: Signer = Signer::with_one_key();
const ACC_BALANCE: Amount = Amount::from_ccd(10_000);
const ENERGY: Energy = Energy { energy: 30_000 };

const MODULE_PATH: &str = "concordium-out/module.wasm.v1";

/// 60.00 USDR, in base units at 2 decimals.
const CAP: Amount128 = 6_000;
const PERIOD_SECONDS: u64 = 30 * 24 * 60 * 60; // 30 days
const LEASE_SECONDS: u64 = 24 * 60 * 60; // 1 day

fn hash(b: u8) -> HashSha2256 { HashSha2256([b; 32]) }

fn policy_hash() -> HashSha2256 { hash(0xAA) }
fn domain_hash() -> HashSha2256 { hash(0xBB) }
fn consent_anchor() -> HashSha2256 { hash(0xCC) }

fn registry_ref() -> AgentRegistryRef {
    AgentRegistryRef {
        registry: ContractAddress::new(10082, 0),
        entry_id: "agent-under-test".to_string(),
    }
}

fn terms() -> Terms {
    Terms {
        token_id: "USDR".to_string(),
        decimals: 2,
        cap: CAP,
        period_seconds: PERIOD_SECONDS,
        lease_seconds: LEASE_SECONDS,
        policy_hash: policy_hash(),
    }
}

fn create_params() -> CreateParams {
    CreateParams {
        agent: AGENT,
        shop: SHOP,
        agent_registry: registry_ref(),
        shop_domain_hash: domain_hash(),
        terms: terms(),
        consent_anchor: consent_anchor(),
        accept_window_seconds: 60 * 60, // 1 hour to accept
    }
}

// ---------------------------------------------------------------------------
// harness
// ---------------------------------------------------------------------------

fn setup() -> (Chain, ContractAddress) {
    let mut chain = Chain::new();
    for acc in [OWNER, AGENT, SHOP, FACILITATOR, STRANGER] {
        chain.create_account(Account::new(acc, ACC_BALANCE));
    }

    let module = module_load_v1(MODULE_PATH).expect(
        "module.wasm.v1 is built — run `cargo concordium build --out concordium-out/module.wasm.v1 --schema-embed`",
    );
    let deployment = chain
        .module_deploy_v1(SIGNER, OWNER, module)
        .expect("deploy module");

    let init = chain
        .contract_init(
            SIGNER,
            OWNER,
            ENERGY,
            InitContractPayload {
                amount: Amount::zero(),
                mod_ref: deployment.module_reference,
                init_name: OwnedContractName::new_unchecked("init_coin_relationships".to_string()),
                param: OwnedParameter::empty(),
            },
        )
        .expect("init coin_relationships");

    (chain, init.contract_address)
}

fn payload<P: Serial>(
    address: ContractAddress,
    entrypoint: &str,
    param: &P,
) -> UpdateContractPayload {
    UpdateContractPayload {
        amount: Amount::zero(),
        address,
        receive_name: OwnedReceiveName::new_unchecked(format!("coin_relationships.{entrypoint}")),
        message: OwnedParameter::from_serial(param).expect("parameter fits"),
    }
}

/// Send an update as `sender`.
fn update<P: Serial>(
    chain: &mut Chain,
    sender: AccountAddress,
    address: ContractAddress,
    entrypoint: &str,
    param: &P,
) -> Result<ContractInvokeSuccess, ContractInvokeError> {
    chain.contract_update(
        SIGNER,
        sender,
        Address::Account(sender),
        ENERGY,
        payload(address, entrypoint, param),
    )
}

/// Read a view entrypoint. Free, changes nothing.
fn view<P: Serial, R: Deserial>(
    chain: &Chain,
    address: ContractAddress,
    entrypoint: &str,
    param: &P,
) -> R {
    chain
        .contract_invoke(
            OWNER,
            Address::Account(OWNER),
            ENERGY,
            payload(address, entrypoint, param),
        )
        .expect("view succeeds")
        .parse_return_value()
        .expect("view return value parses")
}

fn expect_error(result: Result<ContractInvokeSuccess, ContractInvokeError>, want: Error) {
    let err = result.expect_err("call should have been rejected");
    let got: Error = err
        .parse_return_value()
        .expect("contract rejected with its own error type");
    assert_eq!(got, want, "wrong rejection reason");
}

/// Create (owner) + accept (shop). Returns the relationship id.
fn live_relationship(chain: &mut Chain, address: ContractAddress) -> RelationshipId {
    let created = update(chain, OWNER, address, "create", &create_params()).expect("owner creates");
    let id: RelationshipId = created.parse_return_value().expect("id returned");

    update(
        chain,
        SHOP,
        address,
        "accept",
        &AcceptParams {
            id,
            facilitator: FACILITATOR,
            policy_hash: policy_hash(),
        },
    )
    .expect("shop accepts");

    id
}

fn status_of(chain: &Chain, address: ContractAddress, id: RelationshipId) -> StatusResponse {
    view(chain, address, "status", &IdParam { id })
}

fn spend(
    chain: &mut Chain,
    address: ContractAddress,
    sender: AccountAddress,
    id: RelationshipId,
    amount: Amount128,
) -> Result<ContractInvokeSuccess, ContractInvokeError> {
    update(
        chain,
        sender,
        address,
        "record_spend",
        &RecordSpendParams {
            id,
            amount,
            policy_hash: policy_hash(),
            payment_ref: "x402-payload-hash".to_string(),
        },
    )
}

// ---------------------------------------------------------------------------
// lifecycle
// ---------------------------------------------------------------------------

/// A relationship needs two signatures. Until the shop accepts, nothing is live.
#[test]
fn two_signature_accept() {
    let (mut chain, address) = setup();

    let created = update(&mut chain, OWNER, address, "create", &create_params()).expect("create");
    let id: RelationshipId = created.parse_return_value().expect("id");
    assert_eq!(id, 0, "ids start at zero");

    let pending = status_of(&chain, address, id);
    assert!(!pending.live, "a pending relationship is not live");
    assert_eq!(pending.reason, Reason::AwaitingShop);
    assert_eq!(pending.status, Status::Pending);
    assert_eq!(pending.facilitator, None, "no facilitator before accept");

    // A payment cannot be booked against it yet.
    expect_error(spend(&mut chain, address, FACILITATOR, id, 100), Error::NotActive);

    update(
        &mut chain,
        SHOP,
        address,
        "accept",
        &AcceptParams { id, facilitator: FACILITATOR, policy_hash: policy_hash() },
    )
    .expect("shop accepts");

    let live = status_of(&chain, address, id);
    assert!(live.live, "accepted relationship is live");
    assert_eq!(live.reason, Reason::Live);
    assert_eq!(live.facilitator, Some(FACILITATOR));
    assert_eq!(live.remaining, CAP, "full budget at the start");
    assert_eq!(live.cap, CAP);
    assert_eq!(live.spent_this_period, 0);
}

/// Only the shop named in the relationship may accept it.
#[test]
fn only_the_shop_accepts() {
    let (mut chain, address) = setup();
    let created = update(&mut chain, OWNER, address, "create", &create_params()).expect("create");
    let id: RelationshipId = created.parse_return_value().expect("id");

    let accept = AcceptParams { id, facilitator: FACILITATOR, policy_hash: policy_hash() };
    for impostor in [OWNER, AGENT, STRANGER, FACILITATOR] {
        expect_error(
            update(&mut chain, impostor, address, "accept", &accept),
            Error::Unauthorized,
        );
    }
    update(&mut chain, SHOP, address, "accept", &accept).expect("the real shop accepts");
}

/// Both signatures must cover the same terms. A shop that accepts a different
/// policy hash than the owner stored is refused.
#[test]
fn accept_binds_both_sides_to_one_policy() {
    let (mut chain, address) = setup();
    let created = update(&mut chain, OWNER, address, "create", &create_params()).expect("create");
    let id: RelationshipId = created.parse_return_value().expect("id");

    expect_error(
        update(
            &mut chain,
            SHOP,
            address,
            "accept",
            &AcceptParams { id, facilitator: FACILITATOR, policy_hash: hash(0xFF) },
        ),
        Error::PolicyMismatch,
    );
}

/// The shop may not name the agent as its own facilitator — that would let the
/// agent meter its own spending.
#[test]
fn agent_cannot_be_its_own_facilitator() {
    let (mut chain, address) = setup();
    let created = update(&mut chain, OWNER, address, "create", &create_params()).expect("create");
    let id: RelationshipId = created.parse_return_value().expect("id");

    expect_error(
        update(
            &mut chain,
            SHOP,
            address,
            "accept",
            &AcceptParams { id, facilitator: AGENT, policy_hash: policy_hash() },
        ),
        Error::FacilitatorCannotBeAgent,
    );
}

/// Owner, agent and shop must be three distinct accounts.
#[test]
fn roles_must_differ() {
    let (mut chain, address) = setup();

    let mut agent_is_owner = create_params();
    agent_is_owner.agent = OWNER;
    expect_error(
        update(&mut chain, OWNER, address, "create", &agent_is_owner),
        Error::RolesMustDiffer,
    );

    let mut agent_is_shop = create_params();
    agent_is_shop.agent = SHOP;
    expect_error(
        update(&mut chain, OWNER, address, "create", &agent_is_shop),
        Error::RolesMustDiffer,
    );

    let mut shop_is_owner = create_params();
    shop_is_owner.shop = OWNER;
    expect_error(
        update(&mut chain, OWNER, address, "create", &shop_is_owner),
        Error::RolesMustDiffer,
    );
}

/// A shop that sits on a request loses the chance; the owner's authority does
/// not sit there waiting indefinitely.
#[test]
fn accept_window_closes() {
    let (mut chain, address) = setup();
    let created = update(&mut chain, OWNER, address, "create", &create_params()).expect("create");
    let id: RelationshipId = created.parse_return_value().expect("id");

    chain
        .tick_block_time(Duration::from_seconds(60 * 60 + 1))
        .expect("advance past the accept window");

    assert_eq!(status_of(&chain, address, id).reason, Reason::AcceptWindowClosed);
    expect_error(
        update(
            &mut chain,
            SHOP,
            address,
            "accept",
            &AcceptParams { id, facilitator: FACILITATOR, policy_hash: policy_hash() },
        ),
        Error::LeaseExpired,
    );
}

// ---------------------------------------------------------------------------
// the agent holds no role
// ---------------------------------------------------------------------------

/// **The property the whole pitch rests on.** A compromised agent key cannot
/// create, extend, accept, end, revoke or meter authority. Every entrypoint
/// refuses it.
#[test]
fn agent_key_is_rejected_on_every_entrypoint() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    // The agent cannot author authority for itself. It is not the owner, so it
    // would become the owner of a *new* relationship — which is why `create`
    // also forbids agent == owner. Here the agent names itself as agent.
    let mut self_dealt = create_params();
    self_dealt.agent = AGENT;
    expect_error(
        update(&mut chain, AGENT, address, "create", &self_dealt),
        Error::RolesMustDiffer,
    );

    // The agent cannot keep itself alive.
    expect_error(
        update(&mut chain, AGENT, address, "renew", &RenewParams { id, lease_seconds: LEASE_SECONDS }),
        Error::Unauthorized,
    );
    // ... nor accept on the shop's behalf.
    expect_error(
        update(
            &mut chain,
            AGENT,
            address,
            "accept",
            &AcceptParams { id, facilitator: AGENT, policy_hash: policy_hash() },
        ),
        Error::NotPending,
    );
    // ... nor close the relationship to dodge a revoke.
    expect_error(update(&mut chain, AGENT, address, "revoke", &IdParam { id }), Error::Unauthorized);
    expect_error(update(&mut chain, AGENT, address, "end", &IdParam { id }), Error::Unauthorized);
    // ... nor record its own spending.
    expect_error(spend(&mut chain, address, AGENT, id, 1), Error::Unauthorized);

    // After all that, the relationship is untouched.
    let s = status_of(&chain, address, id);
    assert!(s.live);
    assert_eq!(s.spent_this_period, 0);
    assert_eq!(s.settled_count, 0);
}

/// Nor can any unrelated key on the internet.
#[test]
fn stranger_is_rejected() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    expect_error(
        update(&mut chain, STRANGER, address, "renew", &RenewParams { id, lease_seconds: 60 }),
        Error::Unauthorized,
    );
    expect_error(
        update(&mut chain, STRANGER, address, "revoke", &IdParam { id }),
        Error::Unauthorized,
    );
    expect_error(update(&mut chain, STRANGER, address, "end", &IdParam { id }), Error::Unauthorized);
    expect_error(spend(&mut chain, address, STRANGER, id, 1), Error::Unauthorized);
}

/// Even the owner cannot book spending, and even the shop cannot — only the
/// facilitator the shop named.
#[test]
fn only_the_named_facilitator_records_spend() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    expect_error(spend(&mut chain, address, OWNER, id, 100), Error::Unauthorized);
    expect_error(spend(&mut chain, address, SHOP, id, 100), Error::Unauthorized);
    spend(&mut chain, address, FACILITATOR, id, 100).expect("named facilitator may record");
}

// ---------------------------------------------------------------------------
// the cap
// ---------------------------------------------------------------------------

/// Spending accumulates and the cap is a hard ceiling. A payment that would
/// cross it is refused whole — never partially applied.
#[test]
fn cap_is_a_hard_ceiling() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    let remaining: Amount128 = spend(&mut chain, address, FACILITATOR, id, 1_800)
        .expect("18.00 inside the cap")
        .parse_return_value()
        .expect("remaining returned");
    assert_eq!(remaining, CAP - 1_800);

    let s = status_of(&chain, address, id);
    assert_eq!(s.spent_this_period, 1_800);
    assert_eq!(s.remaining, CAP - 1_800);
    assert_eq!(s.settled_count, 1);
    assert_eq!(s.total_settled, 1_800);

    // The demo's manipulated agent: 500.00 against a 60.00 cap.
    expect_error(spend(&mut chain, address, FACILITATOR, id, 50_000), Error::OverCap);

    // Refused whole: the counter did not move.
    let after = status_of(&chain, address, id);
    assert_eq!(after.spent_this_period, 1_800, "a refused payment changes nothing");
    assert_eq!(after.settled_count, 1);

    // Exactly to the cap is allowed; one unit more is not.
    spend(&mut chain, address, FACILITATOR, id, CAP - 1_800).expect("spend to exactly the cap");
    assert_eq!(status_of(&chain, address, id).remaining, 0);
    expect_error(spend(&mut chain, address, FACILITATOR, id, 1), Error::OverCap);
}

/// The budget refills when the period rolls, and rolls by whole periods so an
/// agent cannot earn a fresh budget by waiting a fraction of one.
#[test]
fn period_rolls_and_refills() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    spend(&mut chain, address, FACILITATOR, id, CAP).expect("exhaust the period");
    let before = status_of(&chain, address, id);
    assert_eq!(before.remaining, 0);
    let first_period_start = before.period_start;

    // Most of the way through the period: still exhausted.
    chain
        .tick_block_time(Duration::from_seconds(PERIOD_SECONDS - 10))
        .expect("advance");
    let mid = status_of(&chain, address, id);
    assert_eq!(mid.remaining, 0, "budget does not refill early");
    assert_eq!(mid.period_start, first_period_start, "still the same period");
    expect_error(spend(&mut chain, address, FACILITATOR, id, 1), Error::OverCap);

    // Lease would lapse before the period ends, so renew first. The lease and
    // the budget are deliberately independent clocks.
    update(&mut chain, OWNER, address, "renew", &RenewParams { id, lease_seconds: LEASE_SECONDS })
        .expect("owner renews");

    chain.tick_block_time(Duration::from_seconds(20)).expect("cross the period boundary");
    let rolled = status_of(&chain, address, id);
    assert_eq!(rolled.remaining, CAP, "new period, full budget");
    assert_eq!(rolled.spent_this_period, 0);
    assert_eq!(
        rolled.period_start.timestamp_millis(),
        first_period_start.timestamp_millis() + PERIOD_SECONDS * 1000,
        "period start advanced by exactly one whole period"
    );
    // Lifetime totals are not reset by a roll.
    assert_eq!(rolled.total_settled, CAP);
    assert_eq!(rolled.settled_count, 1);

    spend(&mut chain, address, FACILITATOR, id, CAP).expect("full budget available again");
}

/// A spend is bound to one exact version of the terms. A facilitator running a
/// stale policy cannot book against the current relationship.
#[test]
fn spend_is_bound_to_the_policy_hash() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    expect_error(
        update(
            &mut chain,
            FACILITATOR,
            address,
            "record_spend",
            &RecordSpendParams {
                id,
                amount: 100,
                policy_hash: hash(0xFF), // stale
                payment_ref: "x402".to_string(),
            },
        ),
        Error::PolicyMismatch,
    );
}

// ---------------------------------------------------------------------------
// revoke, end, lease
// ---------------------------------------------------------------------------

/// The owner taps Stop. The next payment is refused. Terminal: no renewal
/// brings it back.
#[test]
fn revoke_is_immediate_and_terminal() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);
    spend(&mut chain, address, FACILITATOR, id, 500).expect("a payment before the stop");

    update(&mut chain, OWNER, address, "revoke", &IdParam { id }).expect("owner revokes");

    let s = status_of(&chain, address, id);
    assert!(!s.live);
    assert_eq!(s.reason, Reason::RevokedByOwner);
    assert_eq!(s.status, Status::Revoked);

    expect_error(spend(&mut chain, address, FACILITATOR, id, 1), Error::NotActive);
    expect_error(
        update(&mut chain, OWNER, address, "renew", &RenewParams { id, lease_seconds: 60 }),
        Error::NotActive,
    );
    expect_error(update(&mut chain, OWNER, address, "revoke", &IdParam { id }), Error::NotActive);
    expect_error(update(&mut chain, SHOP, address, "end", &IdParam { id }), Error::NotActive);
}

/// The shop can walk away too, and that is also terminal.
#[test]
fn shop_can_end_and_it_is_terminal() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    update(&mut chain, SHOP, address, "end", &IdParam { id }).expect("shop ends");
    let s = status_of(&chain, address, id);
    assert_eq!(s.reason, Reason::EndedByShop);
    assert_eq!(s.status, Status::Ended);
    expect_error(spend(&mut chain, address, FACILITATOR, id, 1), Error::NotActive);
    expect_error(
        update(&mut chain, OWNER, address, "renew", &RenewParams { id, lease_seconds: 60 }),
        Error::NotActive,
    );
}

/// **Fails closed.** When nobody renews, authority lapses by itself. This is
/// the beat at 2:05 in the demo: the owner's service is switched off and the
/// rim runs out on camera.
#[test]
fn lease_expiry_stops_the_agent_with_nobody_acting() {
    let (mut chain, address) = setup();

    // A short-lease relationship, like the second one in the demo.
    let mut params = create_params();
    params.terms.lease_seconds = 5 * 60; // 5 minutes
    let created = update(&mut chain, OWNER, address, "create", &params).expect("create");
    let id: RelationshipId = created.parse_return_value().expect("id");
    update(
        &mut chain,
        SHOP,
        address,
        "accept",
        &AcceptParams { id, facilitator: FACILITATOR, policy_hash: policy_hash() },
    )
    .expect("accept");

    spend(&mut chain, address, FACILITATOR, id, 100).expect("inside the lease");

    chain.tick_block_time(Duration::from_seconds(5 * 60 + 1)).expect("let the lease run out");

    let s = status_of(&chain, address, id);
    assert!(!s.live, "authority lapsed without anyone doing anything");
    assert_eq!(s.reason, Reason::LeaseExpired);
    assert_eq!(s.status, Status::Active, "status is untouched; it is the lease that ran out");
    expect_error(spend(&mut chain, address, FACILITATOR, id, 1), Error::LeaseExpired);

    // The owner's service comes back and the relationship resumes. Only the
    // owner can do this.
    expect_error(
        update(&mut chain, AGENT, address, "renew", &RenewParams { id, lease_seconds: 300 }),
        Error::Unauthorized,
    );
    update(&mut chain, OWNER, address, "renew", &RenewParams { id, lease_seconds: 300 })
        .expect("owner renews after the outage");
    assert!(status_of(&chain, address, id).live);
    spend(&mut chain, address, FACILITATOR, id, 100).expect("live again");
}

/// A renewal replaces the lease measured from now, so it can never grant more
/// than a week of future authority — and an owner may use it to tighten.
#[test]
fn renew_replaces_the_lease_and_is_capped() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);
    let before = status_of(&chain, address, id);

    expect_error(
        update(
            &mut chain,
            OWNER,
            address,
            "renew",
            &RenewParams { id, lease_seconds: MAX_LEASE_SECONDS + 1 },
        ),
        Error::LeaseTooLong,
    );
    expect_error(
        update(&mut chain, OWNER, address, "renew", &RenewParams { id, lease_seconds: 0 }),
        Error::InvalidTerms,
    );

    // A week is the most anyone can grant.
    update(
        &mut chain,
        OWNER,
        address,
        "renew",
        &RenewParams { id, lease_seconds: MAX_LEASE_SECONDS },
    )
    .expect("renew to the maximum");
    let maxed = status_of(&chain, address, id);
    assert_eq!(
        maxed.lease_expiry.timestamp_millis(),
        maxed.now.timestamp_millis() + MAX_LEASE_SECONDS * 1000
    );

    // Tightening is allowed: the owner reduces exposure without revoking.
    update(&mut chain, OWNER, address, "renew", &RenewParams { id, lease_seconds: 60 })
        .expect("renew shorter");
    let tightened = status_of(&chain, address, id);
    assert!(
        tightened.lease_expiry < before.lease_expiry,
        "a shorter renewal pulls the expiry in"
    );
}

// ---------------------------------------------------------------------------
// terms validation and views
// ---------------------------------------------------------------------------

#[test]
fn invalid_terms_are_refused() {
    let (mut chain, address) = setup();

    let mut zero_cap = create_params();
    zero_cap.terms.cap = 0;
    expect_error(update(&mut chain, OWNER, address, "create", &zero_cap), Error::InvalidTerms);

    let mut tiny_period = create_params();
    tiny_period.terms.period_seconds = MIN_PERIOD_SECONDS - 1;
    expect_error(update(&mut chain, OWNER, address, "create", &tiny_period), Error::InvalidTerms);

    let mut huge_period = create_params();
    huge_period.terms.period_seconds = MAX_PERIOD_SECONDS + 1;
    expect_error(update(&mut chain, OWNER, address, "create", &huge_period), Error::InvalidTerms);

    let mut long_lease = create_params();
    long_lease.terms.lease_seconds = MAX_LEASE_SECONDS + 1;
    expect_error(update(&mut chain, OWNER, address, "create", &long_lease), Error::LeaseTooLong);

    let mut long_window = create_params();
    long_window.accept_window_seconds = MAX_LEASE_SECONDS + 1;
    expect_error(update(&mut chain, OWNER, address, "create", &long_window), Error::LeaseTooLong);
}

#[test]
fn unknown_relationship_is_not_found() {
    let (mut chain, address) = setup();
    expect_error(update(&mut chain, OWNER, address, "revoke", &IdParam { id: 404 }), Error::NotFound);
    expect_error(spend(&mut chain, address, FACILITATOR, 404, 1), Error::NotFound);
    assert!(
        chain
            .contract_invoke(
                OWNER,
                Address::Account(OWNER),
                ENERGY,
                payload(address, "status", &IdParam { id: 404 }),
            )
            .is_err(),
        "status of an unknown relationship fails"
    );
}

/// One owner, several shops: ids are independent and a revoke hits only one.
#[test]
fn relationships_are_independent() {
    let (mut chain, address) = setup();
    let first = live_relationship(&mut chain, address);

    let mut second_params = create_params();
    second_params.shop = STRANGER; // a second shop
    second_params.terms.cap = 999;
    let created =
        update(&mut chain, OWNER, address, "create", &second_params).expect("second create");
    let second: RelationshipId = created.parse_return_value().expect("id");
    assert_eq!(second, first + 1);
    update(
        &mut chain,
        STRANGER,
        address,
        "accept",
        &AcceptParams { id: second, facilitator: FACILITATOR, policy_hash: policy_hash() },
    )
    .expect("second shop accepts");

    update(&mut chain, OWNER, address, "revoke", &IdParam { id: first }).expect("revoke the first");

    assert!(!status_of(&chain, address, first).live);
    assert!(status_of(&chain, address, second).live, "the other relationship is untouched");
    assert_eq!(status_of(&chain, address, second).cap, 999);

    let count: RelationshipId = view(&chain, address, "count", &());
    assert_eq!(count, 2);
    let ids: Vec<RelationshipId> =
        view(&chain, address, "view_ids", &ViewIdsParams { from: 0, limit: 10 });
    assert_eq!(ids, vec![first, second]);
}

/// The full record is readable, and it carries everything the shop and the
/// owner's dashboard need.
#[test]
fn get_returns_the_whole_record() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    let r: Relationship = view(&chain, address, "get", &IdParam { id });
    assert_eq!(r.owner, OWNER);
    assert_eq!(r.agent, AGENT);
    assert_eq!(r.shop, SHOP);
    assert_eq!(r.facilitator, Some(FACILITATOR));
    assert_eq!(r.status, Status::Active);
    assert_eq!(r.shop_domain_hash, domain_hash());
    assert_eq!(r.consent_anchor, consent_anchor());
    assert_eq!(r.terms.policy_hash, policy_hash());
    assert_eq!(r.terms.cap, CAP);
    assert_eq!(r.terms.token_id, "USDR");
    assert_eq!(r.agent_registry, registry_ref());
}

/// A smart contract cannot stand in for an account in any role.
#[test]
fn contracts_cannot_hold_roles() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    // Calling as a contract address, with the owner as invoker.
    let result = chain.contract_update(
        SIGNER,
        OWNER,
        Address::Contract(ContractAddress::new(1234, 0)),
        ENERGY,
        payload(address, "revoke", &IdParam { id }),
    );
    expect_error(result, Error::ContractSenderNotAllowed);
}
