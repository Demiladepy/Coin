import { readStanding, type Standing } from "@coin/renewer";

export class ConfigError extends Error {}

export interface ServiceConfig {
  readonly network: "testnet" | "mainnet";
  readonly contract: string;
  readonly grpcHost: string;
  readonly grpcPort: number;
  readonly renewerAccount: string;
  readonly keyPath: string;
  readonly standingsPath: string;
  readonly ledgerPath: string;
  readonly intervalSeconds: number;
  readonly fuelFloorMicroCcd: bigint;
}

export type RawEnv = Readonly<Record<string, string | undefined>>;

/**
 * Everything the service needs, or a refusal that names what is missing.
 *
 * Nothing here has a default that could be wrong in a dangerous direction.
 * The network has no default, because defaulting it would mean guessing
 * between a test chain and real money. The key path has no default, because
 * a service that looks for a key in a conventional place is a service that
 * might find someone else's.
 */
export function readConfig(env: RawEnv): ServiceConfig {
  const network = env["COIN_NETWORK"];
  if (network !== "testnet" && network !== "mainnet") {
    throw new ConfigError(
      `COIN_NETWORK must be "testnet" or "mainnet"${network === undefined ? " and is not set" : `, not "${network}"`}`,
    );
  }

  const contract = required(env, "COIN_CONTRACT");
  if (!/^\s*\d+\s*,\s*\d+\s*$/.test(contract)) {
    throw new ConfigError(`COIN_CONTRACT must look like "9001,0", not "${contract}"`);
  }

  const { host, port } = readGrpc(required(env, "CONCORDIUM_GRPC"));

  return {
    network,
    contract: contract.trim(),
    grpcHost: host,
    grpcPort: port,
    renewerAccount: required(env, "COIN_RENEWER_ACCOUNT"),
    keyPath: required(env, "COIN_RENEWER_KEY"),
    standingsPath: required(env, "COIN_RENEWER_STANDINGS"),
    // Beside the standings by default: the two files are one piece of state.
    ledgerPath: env["COIN_RENEWER_LEDGER"] ?? `${required(env, "COIN_RENEWER_STANDINGS")}.ledger.json`,
    intervalSeconds: readInterval(env["COIN_RENEWER_INTERVAL_SECONDS"]),
    fuelFloorMicroCcd: readFloor(env["COIN_RENEWER_FUEL_FLOOR_CCD"]),
  };
}

/** `"grpc.testnet.concordium.com:20000"`. A bare host is refused, not guessed. */
export function readGrpc(value: string): { readonly host: string; readonly port: number } {
  const match = /^([^:\s]+):(\d{1,5})$/.exec(value.trim());
  if (match === null || match[1] === undefined || match[2] === undefined) {
    throw new ConfigError(`CONCORDIUM_GRPC must be "host:port", not "${value}"`);
  }
  const port = Number(match[2]);
  if (port < 1 || port > 65_535) {
    throw new ConfigError(`${port} is not a port`);
  }
  return { host: match[1], port };
}

/**
 * How often to look.
 *
 * Floored at 30 seconds. A tighter loop would not renew anything sooner — the
 * renewal window is hours wide — and it would read the chain hundreds of times
 * a day for nothing.
 */
function readInterval(value: string | undefined): number {
  if (value === undefined) return 300;
  const seconds = Number(value);
  if (!Number.isInteger(seconds) || seconds < 30) {
    throw new ConfigError(
      `COIN_RENEWER_INTERVAL_SECONDS must be a whole number of seconds, 30 or more, not "${value}"`,
    );
  }
  return seconds;
}

function readFloor(value: string | undefined): bigint {
  if (value === undefined) return 2_000_000n;
  const ccd = Number(value);
  if (!Number.isFinite(ccd) || ccd < 0) {
    throw new ConfigError(`COIN_RENEWER_FUEL_FLOOR_CCD must be a number of CCD, not "${value}"`);
  }
  return BigInt(Math.round(ccd * 1_000_000));
}

function required(env: RawEnv, name: string): string {
  const value = env[name];
  if (value === undefined || value.trim() === "") {
    throw new ConfigError(`${name} is not set`);
  }
  return value.trim();
}

/**
 * Read the owner's standing instructions out of a JSON file.
 *
 * A file rather than environment variables, because this is the thing the
 * owner edits — and because it is the record of what they authorised, which
 * should be readable by a person without decoding a shell quoting puzzle.
 */
export function readStandings(text: string, where: string): readonly Standing[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new ConfigError(
      `${where} is not valid JSON: ${error instanceof Error ? error.message : "unparseable"}`,
    );
  }

  const list = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed["relationships"])
      ? parsed["relationships"]
      : null;
  if (list === null) {
    throw new ConfigError(
      `${where} must be a JSON array of instructions, or an object with a "relationships" array`,
    );
  }
  if (list.length === 0) {
    throw new ConfigError(`${where} has no instructions in it; the service would do nothing`);
  }

  const standings: Standing[] = [];
  const seen = new Set<string>();
  for (const [index, entry] of list.entries()) {
    if (!isRecord(entry)) {
      throw new ConfigError(`${where}: entry ${index} is not an object`);
    }
    let standing: Standing;
    try {
      standing = readStanding(entry);
    } catch (error) {
      throw new ConfigError(
        `${where}: entry ${index} is not a usable instruction — ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const key = standing.relationshipId.toString();
    if (seen.has(key)) {
      // Two instructions for one relationship means the owner wrote down two
      // different intentions and the service would silently keep the last one.
      throw new ConfigError(`${where}: relationship ${key} has two instructions; keep one`);
    }
    seen.add(key);
    standings.push(standing);
  }
  return standings;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
