/**
 * A fixture serve for the tests: a fake `runSwamp` that answers
 * `swamp access check` from a small policy table, with exactly the exit codes
 * and the standard output and standard error shapes swamp gave on a real
 * throwaway serve (swamp 20261229.152552.0). It records every call.
 *
 * All names in it are made up.
 *
 * @module
 */
import type { RunSwamp, SwampReply } from "../_lib/serve.ts";

/** One call the fixture saw. */
export interface Call {
  /** The arguments, as given. */
  args: string[];
  /** The folder it ran in. */
  cwd: string;
  /** The environment it was given. */
  env: Record<string, string>;
  /** Its time limit. */
  timeoutMs: number;
}

/** The serve's address swamp prints on standard error before its answer. */
export const REMOTE_LINE = "     Remote   ws://127.0.0.1:19391\n";

/** Reads `--name value` from an argument list. */
export function flag(args: string[], name: string): string | null {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
}

/** The key of one check: subject, action, resource and method. */
export function checkKey(
  subject: string,
  action: string,
  on: string,
  method: string | null,
): string {
  return `${subject}|${action}|${on}|${method ?? ""}`;
}

/** An allow or deny answer, as swamp prints it. */
export function decisionReply(
  args: string[],
  effect: "allow" | "deny",
  grants: number,
): SwampReply {
  const subject = flag(args, "--subject") ?? "";
  const on = flag(args, "--on") ?? "";
  const body = {
    subject,
    action: flag(args, "--action"),
    resource: on.replace(/^behavior:/, "model:"),
    collectives: [],
    effect,
    matchingGrants: Array.from({ length: grants }, (_, i) => ({
      effect,
      grantId: `00000000-0000-4000-8000-00000000000${i}`,
      subject: { kind: "user", name: subject.replace(/^user:/, "") },
    })),
    approveRequiresExplicitGrant: false,
    signalRequiresExplicitGrant: false,
    tagRequiresExplicitGrant: false,
  };
  return {
    code: effect === "allow" ? 0 : 1,
    stdout: JSON.stringify(body, null, 2) + "\n",
    stderr: REMOTE_LINE,
  };
}

/** An error, as swamp prints it on standard error. */
export function errorReply(error: string, code?: string): SwampReply {
  const body: Record<string, string> = { error };
  if (code) body.code = code;
  return {
    code: 1,
    stdout: "",
    stderr: REMOTE_LINE + JSON.stringify(body, null, 2) + "\n",
  };
}

/** swamp's real replies for each way a check failed. */
export const REPLIES = {
  invalidAction: () =>
    errorReply(
      'Server reported invalid_action: Invalid action "fly": must be one of run, read, write, approve, signal, tag, admin',
      "invalid_action",
    ),
  invalidResource: () =>
    errorReply(
      'Server reported access_check_failed: Invalid resource selector "nonsense": expected "<kind>:<pattern>" (e.g. "workflow:@acme/*")',
      "access_check_failed",
    ),
  otherCheckFailure: () =>
    errorReply(
      "Server reported access_check_failed: the policy snapshot is not loaded",
      "access_check_failed",
    ),
  notAdmin: () =>
    errorReply(
      "Server reported unauthorized: Access denied: user:alice does not have 'admin' on access:*",
      "unauthorized",
    ),
  unknownToken: () =>
    errorReply(
      "Authentication failed — run: swamp auth server-login --server ws://127.0.0.1:19391",
    ),
  unreachable: () =>
    errorReply(
      "Could not connect to ws://127.0.0.1:19399/: NetworkError: failed to connect to WebSocket: tcp connect error",
    ),
  notSignedIn: (): SwampReply => ({
    code: 1,
    stdout: "",
    stderr: JSON.stringify(
      {
        error:
          "swamp requires a swamp-club.com account to run.\n\n  Run `swamp auth login` to create an account or sign in.",
        code: "auth_gate_blocked",
        reason: { kind: "no_credential" },
        temporary: false,
      },
      null,
      2,
    ) + "\n",
  }),
  timeout: (): SwampReply => ({
    code: -1,
    stdout: "",
    stderr: "",
    timedOut: true,
  }),
};

/** A fixture serve with a policy table, and what it was asked. */
export interface FixtureServe {
  /** The fake swamp. */
  runSwamp: RunSwamp;
  /** Every call, in order. */
  calls: Call[];
  /** What it answers for one check: its effect and matching grants. */
  answer(args: string[]): SwampReply;
}

/**
 * A fixture serve. `allow` lists the checks it allows, as `checkKey`s, with
 * how many grants match (1 when not given); everything else is denied with no
 * grant. `override` answers a check itself, for the error cases.
 */
export function fixtureServe(opts: {
  allow?: Record<string, number>;
  override?: (args: string[], n: number) => SwampReply | null;
} = {}): FixtureServe {
  const calls: Call[] = [];
  const answer = (args: string[]): SwampReply => {
    const key = checkKey(
      flag(args, "--subject") ?? "",
      flag(args, "--action") ?? "",
      flag(args, "--on") ?? "",
      flag(args, "--method"),
    );
    const grants = opts.allow?.[key];
    return grants === undefined
      ? decisionReply(args, "deny", 0)
      : decisionReply(args, "allow", grants);
  };
  const runSwamp: RunSwamp = (args, { cwd, env, timeoutMs }) => {
    calls.push({ args: [...args], cwd, env: { ...env }, timeoutMs });
    const own = opts.override?.(args, calls.length);
    return Promise.resolve(own ?? answer(args));
  };
  return { runSwamp, calls, answer };
}
