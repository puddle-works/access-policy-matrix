/**
 * @puddleworks/access-policy-matrix — Check swamp access across subjects and
 * resources
 *
 * For a throwaway swamp serve on this computer and a matrix of test logins,
 * actions and resources, run swamp's own access check for every cell with the
 * serve's admin token, compare each decision with an expected allow or deny
 * where one is given, and store one dated result with the full matrix and every
 * mismatch; it creates, changes and revokes no grant or token, and never shows
 * or stores a token.
 *
 * Output: One dated result stored per run. Each cell (login, action, resource
 * and method) with the decision swamp's access check returned (allow or deny),
 * how many grants matched, its expectation if one was given and whether it
 * matched, or the error swamp gave for that cell. Every mismatch listed with
 * its login, action, resource, expected and actual decision. Counts of cells,
 * allows, denies, mismatches and errors, and a verdict: as expected, mismatches
 * found, or checks failed. It names no serve host and holds no token, email,
 * home-folder path or account name.
 *
 * Out of scope:
 * - Changing grants or policies on a serve that is not a throwaway test serve
 * - Real users' credentials; logins are test logins only
 * - Judging whether a policy is right
 *
 * The one program `run` starts is swamp, for `access check` and nothing else,
 * once per cell. No behavior type wraps swamp's access checks, so this is the
 * check itself, not a way around one. The admin token reaches swamp only in a
 * file of a temporary folder that is removed after the run.
 *
 * @module
 */
import { z } from "npm:zod@4";
import {
  ACTIONS,
  cellKey,
  checkMatrixPath,
  MatrixError,
  parseMatrix,
} from "./_lib/matrix.ts";
import {
  checkArgs,
  checkServerUrl,
  childEnv,
  classify,
  type Kind,
  realSwamp,
  REASONS,
  type RunSwamp,
  STOPS,
} from "./_lib/serve.ts";
import {
  holdsToken,
  type Item,
  scrubber,
  scrubDeep,
  summarise,
} from "./_lib/result.ts";

export type { Item } from "./_lib/result.ts";

/** Settings fixed once per model instance by the builder, not the person running it. */
export const GlobalArgsSchema = z.object({
  serverUrl: z.string().min(1).describe(
    "The throwaway test serve to check, as ws:// or http:// on this computer (127.0.0.1, ::1 or localhost) with its port. Any other host is refused before anything runs.",
  ),
  adminToken: z.string().min(1).meta({
    sensitive: true,
    description:
      "A token for an admin of that throwaway serve, read with vault.get(...). Used only to ask the serve for each decision; never shown or stored.",
  }),
});
/** The settings, as the run method receives them. */
export type GlobalArgs = z.infer<typeof GlobalArgsSchema>;

/** Arguments for `run` — one per specification input. */
export const RunArgsSchema = z.object({
  matrixFile: z.string().min(1).describe(
    "Path to a YAML or JSON file, relative to the repo, holding the matrix: logins (test login ids, checked as user:ID), actions (run, read, write, approve, signal, tag or admin), resources (each a swamp resource such as workflow:@acme/deploy, optionally with a method for method-scoped grants), and an optional list of expectations, each a login, action, resource (and method) with allow or deny.",
  ),
});
/** The inputs of one run. */
export type RunArgs = z.infer<typeof RunArgsSchema>;

const KINDS = Object.keys(REASONS) as [Kind, ...Kind[]];
const Effect = z.enum(["allow", "deny"]);

/** One checked cell. */
export const ItemSchema = z.object({
  login: z.string(),
  action: z.enum(ACTIONS),
  resource: z.string(),
  method: z.string().nullable(),
  decision: z.enum(["allow", "deny", "error", "not-checked"]),
  matchingGrants: z.number().int().nullable(),
  error: z.object({ kind: z.enum(KINDS), reason: z.string() }).nullable(),
  expected: Effect.nullable(),
  outcome: z.enum(["match", "mismatch", "not-checked", "no-expectation"]),
});

/**
 * One run's result. One dated result stored per run. Each cell (login, action,
 * resource and method) with the decision swamp's access check returned (allow
 * or deny), how many grants matched, its expectation if one was given and
 * whether it matched, or the error swamp gave for that cell. Every mismatch
 * listed with its login, action, resource, expected and actual decision. Counts
 * of cells, allows, denies, mismatches and errors, and a verdict: as expected,
 * mismatches found, or checks failed. It names no serve host and holds no
 * token, email, home-folder path or account name.
 */
export const ResultSchema = z.object({
  args: RunArgsSchema,
  items: z.array(ItemSchema),
  ranAt: z.iso.datetime(),
  mismatches: z.array(z.object({
    login: z.string(),
    action: z.enum(ACTIONS),
    resource: z.string(),
    method: z.string().nullable(),
    expected: Effect,
    actual: Effect,
  })),
  counts: z.object({
    cells: z.number().int(),
    allow: z.number().int(),
    deny: z.number().int(),
    errors: z.number().int(),
    notChecked: z.number().int(),
    expectations: z.number().int(),
    mismatches: z.number().int(),
  }),
  verdict: z.enum(["as-expected", "mismatches-found", "checks-failed"]),
  summary: z.string(),
});
/** One run's result, as written to the result resource. */
export type Result = z.infer<typeof ResultSchema>;

/** The largest matrix file read. */
const MAX_FILE_BYTES = 1024 * 1024;

/** What `run` reads from outside. Tests swap these. */
export const io = {
  /** Runs swamp. */
  runSwamp: realSwamp as RunSwamp,
  /** The repo the matrix file is read from; the method sets it from its context. */
  repoDir: "",
  /** The environment swamp's own sign-in comes from. */
  env: (): Record<string, string> => Deno.env.toObject(),
  /** Makes the temporary folder the token file goes in. */
  makeTempDir: (): Promise<string> =>
    Deno.makeTempDir({ prefix: "access-policy-matrix-" }),
  /** The time limit of one check. */
  timeoutMs: 10_000,
};

async function readMatrixFile(path: string, token: string): Promise<string> {
  checkMatrixPath(path);
  if (holdsToken(path, token)) {
    throw new MatrixError("matrixFile contains the admin token; take it out.");
  }
  const repo = io.repoDir || Deno.cwd();
  let real: string;
  let realRepo: string;
  try {
    realRepo = await Deno.realPath(repo);
    real = await Deno.realPath(`${repo}/${path}`);
  } catch {
    throw new MatrixError(
      "matrixFile can't be read: no such file in the repo.",
    );
  }
  const sep = Deno.build.os === "windows" ? "\\" : "/";
  if (!real.startsWith(realRepo + sep)) {
    throw new MatrixError("matrixFile must stay inside the repo.");
  }
  // Deno's own errors name the full path, so none of them is let through.
  let info: Deno.FileInfo;
  try {
    info = await Deno.stat(real);
  } catch {
    throw new MatrixError("matrixFile can't be read.");
  }
  if (!info.isFile) throw new MatrixError("matrixFile is not a file.");
  if (info.size > MAX_FILE_BYTES) {
    throw new MatrixError("matrixFile is over 1 MB.");
  }
  let text: string;
  try {
    text = await Deno.readTextFile(real);
  } catch {
    throw new MatrixError("matrixFile can't be read.");
  }
  if (holdsToken(text, token)) {
    throw new MatrixError(
      "The matrix file contains the admin token; take it out.",
    );
  }
  return text;
}

async function checkAll(args: RunArgs, settings: GlobalArgs): Promise<Item[]> {
  const token = settings.adminToken;
  if (token.trim() === "" || /[\r\n]/.test(token)) {
    throw new Error("adminToken must be one line, and not empty.");
  }
  const serverUrl = checkServerUrl(settings.serverUrl);
  const matrix = parseMatrix(
    await readMatrixFile(args.matrixFile, token),
    token,
  );
  const env = childEnv(io.env());
  const dir = await io.makeTempDir();
  try {
    if (Deno.build.os !== "windows") await Deno.chmod(dir, 0o700);
    const tokenFile = `${dir}/token`;
    await Deno.writeTextFile(tokenFile, token, { mode: 0o600 });
    if (Deno.build.os !== "windows") await Deno.chmod(tokenFile, 0o600);
    const items: Item[] = [];
    let stopped = false;
    for (const cell of matrix.cells) {
      const expected = matrix.expected.get(cellKey(cell)) ?? null;
      const base = { ...cell, expected };
      if (stopped) {
        items.push({
          ...base,
          decision: "not-checked",
          matchingGrants: null,
          error: null,
          outcome: expected ? "not-checked" : "no-expectation",
        });
        continue;
      }
      const reply = await io.runSwamp(checkArgs(cell, serverUrl, tokenFile), {
        cwd: dir,
        env,
        timeoutMs: io.timeoutMs,
      });
      const d = classify(reply);
      if (d.decision === "error") {
        items.push({
          ...base,
          decision: "error",
          matchingGrants: null,
          error: { kind: d.kind, reason: REASONS[d.kind] },
          outcome: expected ? "not-checked" : "no-expectation",
        });
        if (STOPS.has(d.kind)) stopped = true;
      } else {
        items.push({
          ...base,
          decision: d.decision,
          matchingGrants: d.matchingGrants,
          error: null,
          outcome: expected === null
            ? "no-expectation"
            : expected === d.decision
            ? "match"
            : "mismatch",
        });
      }
    }
    return items;
  } finally {
    await Deno.remove(dir, { recursive: true }).catch(() => {});
  }
}

/**
 * For a throwaway swamp serve on this computer and a matrix of test logins,
 * actions and resources, run swamp's own access check for every cell with the
 * serve's admin token, compare each decision with an expected allow or deny
 * where one is given, and store one dated result with the full matrix and every
 * mismatch; it creates, changes and revokes no grant or token, and never shows
 * or stores a token.
 *
 * Refuses, before anything runs, a serve that is not on this computer and a
 * matrix file that is outside the repo, invalid, or holds the token, an email
 * or a home path. A check that shows every later check would fail too (swamp
 * not signed in, the token refused, the serve unreachable or too slow) stops
 * the run; the cells left are `not-checked`. Every message it throws is
 * scrubbed of the token.
 */
export async function run(
  args: RunArgs,
  settings: GlobalArgs,
): Promise<Item[]> {
  try {
    return await checkAll(args, settings);
  } catch (e) {
    const scrub = scrubber(settings.adminToken ?? "");
    const message = e instanceof Error ? e.message : String(e);
    throw new Error(scrub(message));
  }
}

/** What the run method calls. Tests swap `run` here to check the wiring without the real behaviour. */
export const behaviour = { run };

interface MethodContext {
  globalArgs: GlobalArgs;
  repoDir?: string;
  logger?: {
    info: (message: string, props: Record<string, unknown>) => void;
    warn: (message: string, props: Record<string, unknown>) => void;
  };
  writeResource: (
    specName: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<{ name: string }>;
}

/** The `@puddleworks/access-policy-matrix` model: one `run` method that writes one result. */
export const model = {
  type: "@puddleworks/access-policy-matrix",
  version: "2026.12.29.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    result: {
      description:
        "One dated result stored per run. Each cell (login, action, " +
        "resource and method) with the decision swamp's access check " +
        "returned (allow or deny), how many grants matched, its expectation " +
        "if one was given and whether it matched, or the error swamp gave " +
        "for that cell. Every mismatch listed with its login, action, " +
        "resource, expected and actual decision. Counts of cells, allows, " +
        "denies, mismatches and errors, and a verdict: as expected, " +
        "mismatches found, or checks failed. It names no serve host and " +
        "holds no token, email, home-folder path or account name.",
      schema: ResultSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
  },
  methods: {
    run: {
      description:
        "For a throwaway swamp serve on this computer and a matrix of test " +
        "logins, actions and resources, run swamp's own access check for " +
        "every cell with the serve's admin token, compare each decision " +
        "with an expected allow or deny where one is given, and store one " +
        "dated result with the full matrix and every mismatch; it creates, " +
        "changes and revokes no grant or token, and never shows or stores a " +
        "token.",
      arguments: RunArgsSchema,
      execute: async (args: RunArgs, context: MethodContext) => {
        if (context.repoDir) io.repoDir = context.repoDir;
        const scrub = scrubber(context.globalArgs.adminToken ?? "");
        const items = await behaviour.run(args, context.globalArgs);
        const result: Result = scrubDeep({
          args,
          items,
          ranAt: new Date().toISOString(),
          ...summarise(items),
        }, scrub);
        const log = (
          level: "info" | "warn",
          message: string,
          props: Record<string, unknown>,
        ) => context.logger?.[level](scrub(message), scrubDeep(props, scrub));
        log("info", "{summary} Verdict: {verdict}", {
          summary: result.summary,
          verdict: result.verdict,
        });
        for (const m of result.mismatches) {
          log(
            "warn",
            "Mismatch: {login} {action} {resource}: expected {expected}, got {actual}",
            { ...m },
          );
        }
        for (const c of result.items) {
          if (c.error) {
            log("warn", "{login} {action} {resource}: {reason}", {
              login: c.login,
              action: c.action,
              resource: c.resource,
              reason: c.error.reason,
            });
          }
        }
        const handle = await context.writeResource("result", "result", result);
        return { dataHandles: [handle] };
      },
    },
  },
};
