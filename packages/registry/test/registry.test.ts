import { describe, expect, it } from "vitest";
import {
  agentActiveCheck,
  agentName,
  agreesWith,
  badgeCheckUrl,
  cardMatchesAnchor,
  explorerUrl,
  HostedAgentRegistry,
  ownerName,
  PinnedAgentRegistry,
  readToolResult,
  REGISTRY_CONTRACT,
  REGISTRY_MESSAGES,
  registryNetworkOf,
  type AgentRecord,
  type RegistryRefusal,
  type RelationshipClaim,
} from "../src/index.js";

const OWNER = "4DDvjwdcLmTy1Ar9FCKKPMiABrS261TvyXJGr4n4ypuuogXeFF";
const AGENT = "3z9dkoTnLi2HEZvjnmKrMec2Gk2NKcEhdi4PugDWzP4GQtZiFa";
const HASH = "1253bd8fa1618f6b5fd2ff741cc8f4d60a0e6ac0f8ea5f32640c71540001e0d0";

function record(over: Partial<AgentRecord> = {}): AgentRecord {
  return {
    network: "testnet",
    tokenAddress: "Mf22soLh1NuZYFgBK8iSs",
    tokenId: "484",
    owner: OWNER,
    wallet: AGENT,
    status: "Active",
    cardUrl: "https://agents.example/card.json",
    cardHash: HASH,
    registeredAt: "2026-06-17T10:08:25.131+00:00",
    ...over,
  };
}

const claim: RelationshipClaim = {
  tokenId: "484",
  owner: OWNER,
  agent: AGENT,
  network: "testnet",
};

/** The real answer shape, captured from the hosted service. */
function toolResult(agent: unknown): unknown {
  return {
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: JSON.stringify(agent) }], isError: false },
  };
}

const LIVE_AGENT = {
  network: "mainnet",
  token_address: "Mf22soLh1NuZYFgBK8iSs",
  token_id: "484",
  token_id_u64: 484,
  owner_account: OWNER,
  agent_uri: "https://tippingservice.co.uk/agents/vigilonmoltbook/.well-known/agent-card.json",
  metadata_hash_hex: HASH,
  agent_wallet: OWNER,
  status: "Active",
  registered_at: "2026-06-17T10:08:25.131+00:00",
};

describe("does the registry agree with the relationship", () => {
  it("agrees when the agent is active, the owner matches and the wallet matches", () => {
    expect(agreesWith(record(), claim)).toBeNull();
  });

  it("refuses an agent that is not in the registry", () => {
    expect(agreesWith("absent", claim)).toBe("not_registered");
  });

  it("refuses rather than allows when the registry cannot be reached", () => {
    expect(agreesWith("unreachable", claim)).toBe("unreachable");
  });

  it("refuses a revoked agent", () => {
    expect(agreesWith(record({ status: "Revoked" }), claim)).toBe("revoked");
  });

  it("refuses when the agent has changed hands", () => {
    expect(agreesWith(record({ owner: AGENT }), claim)).toBe("wrong_owner");
  });

  it("refuses when the registry routes payment somewhere else", () => {
    expect(agreesWith(record({ wallet: OWNER }), claim)).toBe("wrong_wallet");
  });

  it("says so plainly when no payment wallet is set, which is the post-transfer state", () => {
    expect(agreesWith(record({ wallet: null }), claim)).toBe("wallet_unset");
  });

  it("refuses a record read from another network before anything else", () => {
    // Revoked as well, to prove the network check comes first: a mainnet
    // record says nothing about the testnet agent with the same token id.
    const other = record({ network: "mainnet", status: "Revoked" });
    expect(agreesWith(other, claim)).toBe("wrong_network");
  });

  it("does not accept a lowercased account as the same account", () => {
    expect(agreesWith(record({ owner: OWNER.toLowerCase() }), claim)).toBe("wrong_owner");
  });

  it("has a message for every refusal", () => {
    const all: readonly RegistryRefusal[] = [
      "not_registered",
      "revoked",
      "wrong_owner",
      "wrong_wallet",
      "wallet_unset",
      "wrong_network",
      "unreachable",
    ];
    for (const reason of all) expect(REGISTRY_MESSAGES[reason]).toBeTypeOf("string");
  });
});

describe("the Agent Card's integrity anchor", () => {
  it("matches when the fetched card hashes to what the chain stores", () => {
    expect(cardMatchesAnchor(record(), HASH)).toBe(true);
  });

  it("ignores hex case, which carries no meaning", () => {
    expect(cardMatchesAnchor(record(), HASH.toUpperCase())).toBe(true);
  });

  it("fails on any other card", () => {
    expect(cardMatchesAnchor(record(), HASH.replace(/^1/, "2"))).toBe(false);
  });

  it("answers neither true nor false when no card is anchored", () => {
    expect(cardMatchesAnchor(record({ cardHash: null }), HASH)).toBeNull();
    expect(cardMatchesAnchor(record(), null)).toBeNull();
  });
});

describe("reading the service's answer", () => {
  it("reads a real agent record", () => {
    const result = readToolResult(toolResult(LIVE_AGENT), "mainnet");
    expect(result).toMatchObject({
      tokenAddress: "Mf22soLh1NuZYFgBK8iSs",
      tokenId: "484",
      owner: OWNER,
      wallet: OWNER,
      status: "Active",
      cardHash: HASH,
    });
  });

  it("takes the network from the request, not from the answer", () => {
    // The answer says mainnet. Were that believed, a testnet agent could be
    // presented as a mainnet one and `agreesWith` would never catch it.
    const result = readToolResult(toolResult(LIVE_AGENT), "testnet");
    expect(result).toMatchObject({ network: "testnet" });
  });

  it("treats a null record as an answer about the agent", () => {
    expect(readToolResult(toolResult(null), "mainnet")).toBe("absent");
  });

  it("treats a JSON-RPC error as not having asked", () => {
    const body = { jsonrpc: "2.0", id: 1, error: { code: -32602, message: "bad" } };
    expect(readToolResult(body, "mainnet")).toBe("unreachable");
  });

  it("treats a tool-level error as not having asked", () => {
    const body = { jsonrpc: "2.0", id: 1, result: { content: [], isError: true } };
    expect(readToolResult(body, "mainnet")).toBe("unreachable");
  });

  it("refuses a record with an unknown status rather than guessing", () => {
    const body = toolResult({ ...LIVE_AGENT, status: "Suspended" });
    expect(readToolResult(body, "mainnet")).toBe("unreachable");
  });

  it("refuses a record missing its owner", () => {
    const { owner_account: _omitted, ...rest } = LIVE_AGENT;
    expect(readToolResult(toolResult(rest), "mainnet")).toBe("unreachable");
  });

  it("keeps the token id as a string, because a u64 does not fit a number", () => {
    const big = { ...LIVE_AGENT, token_id: "18446744073709551615" };
    expect(readToolResult(toolResult(big), "mainnet")).toMatchObject({
      tokenId: "18446744073709551615",
    });
  });

  it("drops a metadata hash that is not 32 bytes of hex", () => {
    const body = toolResult({ ...LIVE_AGENT, metadata_hash_hex: "not-a-hash" });
    expect(readToolResult(body, "mainnet")).toMatchObject({ cardHash: null });
  });

  it("survives text that is not JSON", () => {
    const body = { jsonrpc: "2.0", result: { content: [{ type: "text", text: "<html>" }] } };
    expect(readToolResult(body, "mainnet")).toBe("unreachable");
  });

  it("survives a body that is not an object at all", () => {
    expect(readToolResult("nope", "mainnet")).toBe("unreachable");
    expect(readToolResult(null, "mainnet")).toBe("unreachable");
  });
});

describe("the hosted registry client", () => {
  function stub(responses: readonly (() => Response)[]): {
    readonly fetch: typeof fetch;
    readonly calls: { count: number; bodies: string[] };
  } {
    const calls = { count: 0, bodies: [] as string[] };
    const fake = (async (_url: string | URL | Request, init?: RequestInit) => {
      calls.bodies.push(String(init?.body ?? ""));
      const next = responses[Math.min(calls.count, responses.length - 1)];
      calls.count += 1;
      if (next === undefined) throw new Error("no response configured");
      return next();
    }) as unknown as typeof fetch;
    return { fetch: fake, calls };
  }

  const ok = () => new Response(JSON.stringify(toolResult(LIVE_AGENT)), { status: 200 });

  it("reads an agent over the wire", async () => {
    const { fetch: fake, calls } = stub([ok]);
    const registry = new HostedAgentRegistry({ fetch: fake });
    expect(await registry.lookup("484", "testnet")).toMatchObject({ owner: OWNER });
    expect(calls.bodies[0]).toContain('"agent_of"');
    expect(calls.bodies[0]).toContain('"network":"testnet"');
  });

  it("does not ask twice inside the cache window", async () => {
    const { fetch: fake, calls } = stub([ok]);
    const registry = new HostedAgentRegistry({ fetch: fake, now: () => 1_000 });
    await registry.lookup("484", "testnet");
    await registry.lookup("484", "testnet");
    expect(calls.count).toBe(1);
  });

  it("keeps networks apart in the cache", async () => {
    const { fetch: fake, calls } = stub([ok]);
    const registry = new HostedAgentRegistry({ fetch: fake, now: () => 1_000 });
    await registry.lookup("484", "testnet");
    await registry.lookup("484", "mainnet");
    expect(calls.count).toBe(2);
  });

  it("never caches a failure, so one bad request is not a minute of refusals", async () => {
    const { fetch: fake, calls } = stub([() => new Response("", { status: 503 }), ok]);
    const registry = new HostedAgentRegistry({ fetch: fake, now: () => 1_000 });
    expect(await registry.lookup("484", "testnet")).toBe("unreachable");
    expect(await registry.lookup("484", "testnet")).toMatchObject({ owner: OWNER });
    expect(calls.count).toBe(2);
  });

  it("reports a rate-limited request as unreachable, not as an absent agent", async () => {
    const { fetch: fake } = stub([() => new Response("", { status: 429 })]);
    const registry = new HostedAgentRegistry({ fetch: fake });
    expect(await registry.lookup("484", "testnet")).toBe("unreachable");
  });

  it("reports a thrown request as unreachable", async () => {
    const fake = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    const registry = new HostedAgentRegistry({ fetch: fake });
    expect(await registry.lookup("484", "testnet")).toBe("unreachable");
  });

  it("refuses a token id that is not a u64 without making a request", async () => {
    const { fetch: fake, calls } = stub([ok]);
    const registry = new HostedAgentRegistry({ fetch: fake });
    for (const bad of ["", "-1", "1.5", "484/../485", "484; drop"]) {
      expect(await registry.lookup(bad, "testnet")).toBe("absent");
    }
    expect(calls.count).toBe(0);
  });
});

describe("a registry the reader pins", () => {
  it("answers for what it holds and says absent for the rest", async () => {
    const pinned = new PinnedAgentRegistry(new Map([["testnet:484", record()]]));
    expect(await pinned.lookup("484", "testnet")).toMatchObject({ owner: OWNER });
    expect(await pinned.lookup("485", "testnet")).toBe("absent");
    expect(await pinned.lookup("484", "mainnet")).toBe("absent");
  });
});

describe("naming an agent", () => {
  it("maps Coin's CAIP-2 networks to registry networks", () => {
    expect(registryNetworkOf("ccd:4221332d34e1694168c2a0c0b3fd0f27")).toBe("testnet");
    expect(registryNetworkOf("ccd:9dd9ca4d19e9393877d2c44b70f89acb")).toBe("mainnet");
    expect(registryNetworkOf("eip155:1")).toBeNull();
    expect(registryNetworkOf("ccd:something-else")).toBeNull();
    expect(registryNetworkOf("ccd")).toBeNull();
  });

  it("writes the agent as a CAIP-19 asset identifier", () => {
    expect(agentName(record())).toBe(
      "ccd:4221332d34e1694168c2a0c0b3fd0f27/cis-2:Mf22soLh1NuZYFgBK8iSs",
    );
  });

  it("writes the accountable owner as CAIP-10", () => {
    expect(ownerName(record())).toBe(`ccd:4221332d34e1694168c2a0c0b3fd0f27:${OWNER}`);
  });

  it("declines to name an agent on a devnet, where the chain has no stable id", () => {
    expect(agentName(record({ network: "devnet" }))).toBeNull();
    expect(ownerName(record({ network: "devnet" }))).toBeNull();
    expect(explorerUrl(record({ network: "devnet" }))).toBeNull();
  });

  it("links the contract on the right explorer", () => {
    expect(explorerUrl(record())).toBe("https://testnet.ccdscan.io/contract/12802/0");
    expect(explorerUrl(record({ network: "mainnet" }))).toBe(
      "https://ccdscan.io/contract/10082/0",
    );
  });

  it("pins the published mainnet contract", () => {
    expect(REGISTRY_CONTRACT.mainnet).toEqual({ index: 10082, subindex: 0 });
  });

  it("builds a badge-check URL a reader can open", () => {
    expect(badgeCheckUrl("Mf22soLh1NuZYFgBK8iSs")).toBe(
      "https://agent-registry-mcp.concordium.com/v1/check-badge/Mf22soLh1NuZYFgBK8iSs",
    );
  });
});

describe("the gate the tenth rule asks", () => {
  function gate(
    over: Partial<Parameters<typeof agentActiveCheck>[0]> = {},
  ): {
    readonly check: (agent: string, id: bigint) => Promise<boolean>;
    readonly refusals: RegistryRefusal[];
  } {
    const refusals: RegistryRefusal[] = [];
    const check = agentActiveCheck({
      registry: new PinnedAgentRegistry(new Map([["testnet:484", record()]])),
      readClaim: async () => claim,
      required: true,
      onRefusal: (reason) => refusals.push(reason),
      ...over,
    });
    return { check, refusals };
  }

  it("allows an agent the registry agrees about", async () => {
    const { check, refusals } = gate();
    expect(await check(AGENT, 7n)).toBe(true);
    expect(refusals).toEqual([]);
  });

  it("refuses an unregistered relationship when the shop insists", async () => {
    const { check, refusals } = gate({ readClaim: async () => null });
    expect(await check(AGENT, 7n)).toBe(false);
    expect(refusals).toEqual(["not_registered"]);
  });

  it("allows an unregistered relationship when the shop does not insist", async () => {
    const { check, refusals } = gate({ readClaim: async () => null, required: false });
    expect(await check(AGENT, 7n)).toBe(true);
    expect(refusals).toEqual([]);
  });

  it("refuses when the paying account is not the agent the terms name", async () => {
    const { check, refusals } = gate();
    expect(await check(OWNER, 7n)).toBe(false);
    expect(refusals).toEqual(["wrong_wallet"]);
  });

  it("refuses a revoked agent and says which refusal it was", async () => {
    const revoked = new Map([["testnet:484", record({ status: "Revoked" })]]);
    const { check, refusals } = gate({ registry: new PinnedAgentRegistry(revoked) });
    expect(await check(AGENT, 7n)).toBe(false);
    expect(refusals).toEqual(["revoked"]);
  });

  it("refuses when the registry cannot be reached, however the shop is configured", async () => {
    const offline = { lookup: async () => "unreachable" as const };
    for (const required of [true, false]) {
      const { check, refusals } = gate({ registry: offline, required });
      expect(await check(AGENT, 7n)).toBe(false);
      expect(refusals).toEqual(["unreachable"]);
    }
  });

  it("refuses an agent whose registry entry names a token id that does not exist", async () => {
    const empty = new PinnedAgentRegistry(new Map());
    const { check, refusals } = gate({ registry: empty });
    expect(await check(AGENT, 7n)).toBe(false);
    expect(refusals).toEqual(["not_registered"]);
  });
});
