import type { AgentRecord, AgentRegistry, Lookup, RegistryNetwork, RegistryStatus } from "./types.js";

/** Concordium's hosted Agent Registry service. */
export const HOSTED_SERVICE = "https://agent-registry-mcp.concordium.com" as const;

/**
 * Where a reader can see the same agent for themselves.
 *
 * `/v1/check-badge/{id}` takes either a token address or an account, needs no
 * key, and reports the on-chain record together with the Agent Card integrity
 * check. It is in this package so that a refusal can carry the URL that
 * disputes it.
 */
export function badgeCheckUrl(tokenAddress: string, service: string = HOSTED_SERVICE): string {
  return `${service}/v1/check-badge/${encodeURIComponent(tokenAddress)}`;
}

/**
 * Reads CIS-8004 through Concordium's hosted registry service.
 *
 * The service is a Model Context Protocol server with a JSON-RPC endpoint at
 * `/mcp`, holds no keys, and reads straight from a node. Its `agent_of` tool
 * returns one agent's full on-chain record, which is all a shop needs.
 *
 * Using a hosted reader rather than a node is a real dependency and worth
 * naming: it means a shop trusts Concordium's service to report the chain
 * honestly. Two things make that defensible here and one makes it temporary.
 *
 * Defensible: the registry check is not the authority check. Authority is read
 * from Coin's own contract, and a registry answer can only ever refuse a
 * payment that authority already allowed — so a lying service cannot widen
 * what an agent may spend, only narrow it. And every answer is independently
 * checkable at `badgeCheckUrl`, by anyone, after the fact.
 *
 * Temporary: swapping this for a direct gRPC read against a node is one
 * implementation of one interface, and `AgentRegistry` is that interface.
 */
export class HostedAgentRegistry implements AgentRegistry {
  private readonly cache = new Map<string, { at: number; value: Lookup }>();

  constructor(
    private readonly options: {
      readonly service?: string;
      readonly fetch?: typeof fetch;
      /** Defaults to 60s. Short, because a revoke should bite quickly. */
      readonly cacheMs?: number;
      readonly timeoutMs?: number;
      readonly now?: () => number;
    } = {},
  ) {}

  async lookup(tokenId: string, network: RegistryNetwork): Promise<Lookup> {
    // A token id is a u64 and reaches us from a terms document. Rejecting
    // anything else here keeps a crafted value out of the request body, and
    // out of the cache keys below.
    if (!/^[0-9]{1,20}$/.test(tokenId)) return "absent";

    const now = this.options.now?.() ?? Date.now();
    const key = `${network}:${tokenId}`;
    const held = this.cache.get(key);
    // An `unreachable` is never cached: it says nothing about the agent, and
    // holding it would turn one failed request into a minute of refusals.
    if (held !== undefined && now - held.at < (this.options.cacheMs ?? 60_000)) {
      return held.value;
    }

    const value = await this.read(tokenId, network);
    if (value !== "unreachable") this.cache.set(key, { at: now, value });
    return value;
  }

  private async read(tokenId: string, network: RegistryNetwork): Promise<Lookup> {
    const get = this.options.fetch ?? globalThis.fetch;
    if (get === undefined) return "unreachable";

    const service = this.options.service ?? HOSTED_SERVICE;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 5_000);
    try {
      const response = await get(`${service}/mcp`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "agent_of", arguments: { token_id: tokenId, network } },
        }),
      });
      // 429 is the documented rate-limit answer. It is unreachable rather than
      // absent: the shop was turned away, not told the agent does not exist.
      if (!response.ok) return "unreachable";
      return readToolResult(await response.json(), network);
    } catch {
      return "unreachable";
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * A registry whose answers the reader already holds.
 *
 * For tests, and for a shop that would rather pin the agents it deals with
 * than ask a service on every payment.
 */
export class PinnedAgentRegistry implements AgentRegistry {
  constructor(private readonly records: ReadonlyMap<string, AgentRecord>) {}

  async lookup(tokenId: string, network: RegistryNetwork): Promise<Lookup> {
    return this.records.get(`${network}:${tokenId}`) ?? "absent";
  }
}

/**
 * Pulls an agent record out of a JSON-RPC tool result.
 *
 * The service answers `tools/call` with the record as a JSON *string* inside
 * `result.content[0].text`, which is the Model Context Protocol content shape
 * rather than anything registry-specific. Everything below is a check on a
 * value that arrived over the network, so each field is read rather than cast.
 */
export function readToolResult(body: unknown, network: RegistryNetwork): Lookup {
  if (!isRecord(body)) return "unreachable";
  if ("error" in body) return "unreachable";

  const result = body["result"];
  if (!isRecord(result)) return "unreachable";
  if (result["isError"] === true) return "unreachable";

  const content = result["content"];
  if (!Array.isArray(content) || content.length === 0) return "unreachable";
  const first: unknown = content[0];
  if (!isRecord(first) || typeof first["text"] !== "string") return "unreachable";

  let payload: unknown;
  try {
    payload = JSON.parse(first["text"]);
  } catch {
    return "unreachable";
  }
  // The tool documents null for "no agent at this token id", which is an
  // answer about the agent and so is cacheable.
  if (payload === null) return "absent";
  return readRecord(payload, network);
}

function readRecord(payload: unknown, network: RegistryNetwork): Lookup {
  if (!isRecord(payload)) return "unreachable";

  const status = payload["status"];
  if (status !== "Active" && status !== "Revoked") return "unreachable";

  const tokenAddress = payload["token_address"];
  const owner = payload["owner_account"];
  if (typeof tokenAddress !== "string" || typeof owner !== "string") return "unreachable";

  const tokenId = payload["token_id"];
  if (typeof tokenId !== "string" && typeof tokenId !== "number") return "unreachable";

  // The network is taken from the request, not from the answer. A service that
  // echoed the wrong one would otherwise be able to present a testnet agent as
  // a mainnet agent, and `agreesWith` compares this field against the terms.
  return {
    network,
    tokenAddress,
    tokenId: String(tokenId),
    owner,
    wallet: optionalString(payload["agent_wallet"]),
    status: status satisfies RegistryStatus,
    cardUrl: optionalString(payload["agent_uri"]),
    cardHash: optionalHex(payload["metadata_hash_hex"]),
    registeredAt: optionalString(payload["registered_at"]),
  };
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function optionalHex(value: unknown): string | null {
  return typeof value === "string" && /^[0-9a-fA-F]{64}$/.test(value) ? value.toLowerCase() : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
