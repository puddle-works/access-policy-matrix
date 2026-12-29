/**
 * The throwaway serve: checking its address, the environment swamp is given,
 * the one command run for each cell, `swamp access check`, and how its reply
 * becomes a decision.
 *
 * swamp's own text (its answer's other fields, its error messages) is read
 * only to tell an allow from a deny and one failure from another, and is never
 * kept: it can echo the serve's address, a sign-in hint or anything else.
 *
 * @module
 */
import type { Cell } from "./matrix.ts";

/** A serve address that is refused; the message never holds it. */
export class ServeError extends Error {
  /** @param message what is wrong, without the address */
  constructor(message: string) {
    super(message);
    this.name = "ServeError";
  }
}

const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);

/**
 * Checks serverUrl: `ws://` or `http://`, a host on this computer
 * (127.0.0.1, ::1 or localhost) and a port, and nothing else. Returns it as
 * given; throws a ServeError that doesn't repeat it.
 */
export function checkServerUrl(text: string): string {
  const refuse = (why: string): never => {
    throw new ServeError(
      `serverUrl must be a throwaway serve on this computer, as ws://127.0.0.1:PORT, ws://[::1]:PORT or http://localhost:PORT: ${why}.`,
    );
  };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return refuse("it is not a URL");
  }
  if (url.protocol !== "ws:" && url.protocol !== "http:") {
    refuse("only ws:// and http:// are taken");
  }
  if (!LOOPBACK.has(url.hostname)) refuse("its host is not this computer");
  if (url.username || url.password) refuse("it must hold no user or password");
  if (url.port === "") refuse("it must give the serve's port");
  if (
    url.pathname !== "/" || url.search || url.hash || /[?#]/.test(text)
  ) {
    refuse("it must have no path, query or fragment");
  }
  return text;
}

/** The variables swamp reads for its own swamp-club sign-in, passed on when set. */
export const SIGN_IN_VARS = [
  "SWAMP_CONFIG_DIR",
  "SWAMP_HOME",
  "XDG_CONFIG_HOME",
  "SWAMP_API_KEY",
  "SWAMP_API_KEY_FILE",
  "SWAMP_SIGNIN_TOKEN",
  "SWAMP_CLUB_URL",
] as const;

/**
 * The environment swamp runs with: PATH, HOME and TMPDIR, swamp's own sign-in
 * variables when set, and telemetry off. Everything else is dropped, a serve
 * token or serve address the caller has set among it, so only `--server` and
 * `--token-file` decide which serve is asked and with which token.
 */
export function childEnv(
  parent: Record<string, string>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of ["PATH", "HOME", "TMPDIR", ...SIGN_IN_VARS]) {
    const v = parent[name];
    if (v !== undefined) env[name] = v;
  }
  env.SWAMP_NO_TELEMETRY = "1";
  return env;
}

/** The arguments of one cell's check, exactly. */
export function checkArgs(
  cell: Cell,
  serverUrl: string,
  tokenFile: string,
): string[] {
  return [
    "access",
    "check",
    "--subject",
    `user:${cell.login}`,
    "--action",
    cell.action,
    "--on",
    cell.resource,
    ...(cell.method ? ["--method", cell.method] : []),
    "--server",
    serverUrl,
    "--token-file",
    tokenFile,
    "--json",
  ];
}

/** What a run of swamp gives back. */
export interface SwampReply {
  /** The exit code; -1 when it was stopped or did not start. */
  code: number;
  /** Standard output: the answer, for an allow or a deny. */
  stdout: string;
  /** Standard error: where swamp writes a failure, read only to classify it. */
  stderr: string;
  /** It ran past its time limit and was stopped. */
  timedOut?: boolean;
  /** There is no swamp on the PATH. */
  notFound?: boolean;
}

/** How one check is run. */
export interface RunOptions {
  /** The folder to run in. */
  cwd: string;
  /** The whole environment swamp gets. */
  env: Record<string, string>;
  /** Stop it after this long. */
  timeoutMs: number;
}

/** Runs swamp with these arguments. Tests give a fake. */
export type RunSwamp = (
  args: string[],
  opts: RunOptions,
) => Promise<SwampReply>;

/** Runs the real swamp, with a cleared environment and a time limit. */
export const realSwamp: RunSwamp = async (args, { cwd, env, timeoutMs }) => {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  try {
    // swamp-quality-ignore deno-command: each cell is checked through swamp itself, `swamp access check`; arguments are a list, never a shell line, and the environment is cleared
    const out = await new Deno.Command("swamp", {
      args,
      cwd,
      env,
      clearEnv: true,
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
      signal: stop.signal,
    }).output();
    const text = new TextDecoder();
    return {
      code: out.code,
      stdout: text.decode(out.stdout),
      stderr: text.decode(out.stderr),
      timedOut: stop.signal.aborted,
    };
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) {
      return { code: -1, stdout: "", stderr: "", notFound: true };
    }
    return { code: -1, stdout: "", stderr: "", timedOut: stop.signal.aborted };
  } finally {
    clearTimeout(timer);
  }
};

/** Why a cell could not be checked. */
export type Kind =
  | "not-signed-in"
  | "unauthorized"
  | "unreachable"
  | "timeout"
  | "no-swamp"
  | "invalid-action"
  | "invalid-resource"
  | "failed";

/** The fixed reason stored for each kind. */
export const REASONS: Record<Kind, string> = {
  "not-signed-in":
    "swamp on this computer is not signed in to swamp-club, which access checks need.",
  unauthorized: "The admin token was refused by the serve.",
  unreachable: "The serve could not be reached.",
  timeout: "The serve did not answer within 10 seconds.",
  "no-swamp": "swamp is not on the PATH.",
  "invalid-action": "swamp does not know this action.",
  "invalid-resource": "swamp does not accept this resource.",
  failed: "swamp could not check this cell.",
};

/** The kinds after which every later check would fail too: the run stops. */
export const STOPS: ReadonlySet<Kind> = new Set<Kind>([
  "not-signed-in",
  "unauthorized",
  "unreachable",
  "timeout",
  "no-swamp",
]);

/** One cell's decision, or why there is none. */
export type Decision =
  | { decision: "allow" | "deny"; matchingGrants: number }
  | { decision: "error"; kind: Kind };

function parseObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  try {
    const v = JSON.parse(text.slice(start, end + 1));
    return v !== null && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** Turns swamp's reply to one check into a decision or a fixed kind of error. */
export function classify(reply: SwampReply): Decision {
  if (reply.notFound) return { decision: "error", kind: "no-swamp" };
  if (reply.timedOut) return { decision: "error", kind: "timeout" };
  const answer = parseObject(reply.stdout);
  if (answer) {
    const grants = Array.isArray(answer.matchingGrants)
      ? answer.matchingGrants.length
      : 0;
    if (answer.effect === "allow" && reply.code === 0) {
      return { decision: "allow", matchingGrants: grants };
    }
    if (answer.effect === "deny" && (reply.code === 0 || reply.code === 1)) {
      return { decision: "deny", matchingGrants: grants };
    }
  }
  const err = parseObject(reply.stderr);
  const code = typeof err?.code === "string" ? err.code : "";
  const text = typeof err?.error === "string" ? err.error : "";
  const kind: Kind = code === "auth_gate_blocked"
    ? "not-signed-in"
    : code === "unauthorized" || text.startsWith("Authentication failed")
    ? "unauthorized"
    : text.startsWith("Could not connect")
    ? "unreachable"
    : code === "invalid_action"
    ? "invalid-action"
    : code === "access_check_failed" && text.includes("Invalid resource")
    ? "invalid-resource"
    : "failed";
  return { decision: "error", kind };
}
