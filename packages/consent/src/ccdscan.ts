import type { AnchorTransaction, ChainReader } from "./check.js";

/**
 * Read anchors from CCDScan, Concordium's public explorer API.
 *
 * Chosen over a node for one reason: a stranger checking Coin's claims should
 * not have to run a Concordium node first. This reader needs no key, no
 * account and no install, and it reads the same chain the explorer shows — so
 * the transaction hash in a refusal is a link a judge can open.
 *
 * It is a trusted third party, which is worth saying rather than hiding. Two
 * things limit what that costs. The reader is an interface, and a node-backed
 * implementation satisfies it without anything above changing. And a lying
 * explorer can only make a consent check *fail*: every field it returns is
 * compared against a hash the relationship contract already committed to, so
 * no answer it invents can make an unbacked consent verify.
 */
export const CCDSCAN: Readonly<Record<"mainnet" | "testnet", string>> = {
  mainnet: "https://api-ccdscan.mainnet.concordium.software/api/graphql",
  testnet: "https://api-ccdscan.testnet.concordium.com/api/graphql",
};

export function explorerTransactionUrl(hash: string, network: "mainnet" | "testnet"): string {
  const host = network === "mainnet" ? "ccdscan.io" : "testnet.ccdscan.io";
  return `https://${host}/transactions?dcount=1&dentity=transaction&dhash=${hash}`;
}

const QUERY = `query($hash:String!){
  transactionByTransactionHash(transactionHash:$hash){
    transactionHash
    senderAccountAddress{ asString }
    block{ blockSlotTime finalized }
    transactionType{ ... on AccountTransaction { accountTransactionType } }
    result{
      __typename
      ... on Success { events(first:10){ nodes{ __typename ... on DataRegistered { dataAsHex } } } }
    }
  }
}`;

export class CcdScanReader implements ChainReader {
  constructor(
    private readonly options: {
      readonly network?: "mainnet" | "testnet";
      readonly endpoint?: string;
      readonly fetch?: typeof fetch;
      readonly timeoutMs?: number;
    } = {},
  ) {}

  async transaction(hash: string): Promise<AnchorTransaction | null> {
    // A transaction hash is 32 bytes of hex. Checked before it reaches a
    // request body, because this value arrives inside a consent document.
    if (!/^[0-9a-fA-F]{64}$/.test(hash)) return null;

    const get = this.options.fetch ?? globalThis.fetch;
    if (get === undefined) throw new Error("no fetch available");

    const endpoint = this.options.endpoint ?? CCDSCAN[this.options.network ?? "testnet"];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 8_000);
    let body: unknown;
    try {
      const response = await get(endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: QUERY, variables: { hash: hash.toLowerCase() } }),
      });
      if (!response.ok) throw new Error(`CCDScan answered ${response.status}`);
      body = await response.json();
    } finally {
      clearTimeout(timer);
    }
    return readTransaction(body);
  }
}

/**
 * Pull one transaction out of a GraphQL answer.
 *
 * Throws on a malformed answer and returns null only for "no such
 * transaction", so that a broken explorer is reported as `unreachable` rather
 * than as a missing anchor. Saying "that transaction does not exist" when the
 * truth is "I could not tell" is the mistake this shape exists to prevent.
 */
export function readTransaction(body: unknown): AnchorTransaction | null {
  if (!isRecord(body)) throw new Error("CCDScan answered something that is not an object");
  if ("errors" in body) throw new Error("CCDScan reported an error");

  const data = body["data"];
  if (!isRecord(data)) throw new Error("CCDScan answered without data");

  const tx = data["transactionByTransactionHash"];
  if (tx === null || tx === undefined) return null;
  if (!isRecord(tx)) throw new Error("CCDScan answered with a malformed transaction");

  const hash = tx["transactionHash"];
  if (typeof hash !== "string") throw new Error("CCDScan answered without a transaction hash");

  const sender = isRecord(tx["senderAccountAddress"]) ? tx["senderAccountAddress"]["asString"] : null;
  const block = isRecord(tx["block"]) ? tx["block"] : undefined;
  const type = isRecord(tx["transactionType"]) ? tx["transactionType"] : undefined;
  const result = isRecord(tx["result"]) ? tx["result"] : undefined;

  return {
    hash,
    sender: typeof sender === "string" ? sender : null,
    finalized: block?.["finalized"] === true,
    succeeded: result?.["__typename"] === "Success",
    kind: typeof type?.["accountTransactionType"] === "string" ? type["accountTransactionType"] : null,
    dataHex: firstRegisteredData(result),
    at: typeof block?.["blockSlotTime"] === "string" ? block["blockSlotTime"] : null,
  };
}

function firstRegisteredData(result: Record<string, unknown> | undefined): string | null {
  const events = isRecord(result?.["events"]) ? result["events"]["nodes"] : undefined;
  if (!Array.isArray(events)) return null;
  for (const event of events) {
    if (isRecord(event) && event["__typename"] === "DataRegistered") {
      const hex = event["dataAsHex"];
      if (typeof hex === "string") return hex;
    }
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
