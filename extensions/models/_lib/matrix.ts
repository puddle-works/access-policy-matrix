/**
 * Reading and checking the matrix file: test logins, actions and resources,
 * and the optional expectations, made into one cell per login, action and
 * resource.
 *
 * Every value that reaches swamp is held to a fixed pattern here, so none can
 * start with `-` and be read as an option. A value that looks like an email
 * address or a home folder is refused, so none reaches the stored result.
 * Messages name a field and its position, never the value, which could be
 * anything.
 *
 * @module
 */
import { parse as parseYaml } from "jsr:@std/yaml@1.0.10";
import { z } from "npm:zod@4";
import { holdsToken } from "./result.ts";

/** The actions swamp's access check knows. */
export const ACTIONS = [
  "run",
  "read",
  "write",
  "approve",
  "signal",
  "tag",
  "admin",
] as const;
/** One of swamp's actions. */
export type Action = typeof ACTIONS[number];

/** The most cells one run checks. */
export const MAX_CELLS = 1000;

/** A test login's id: what follows `user:`. */
export const LOGIN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** A resource: `KIND:PATTERN`, the pattern without whitespace. */
export const RESOURCE = /^[a-z][a-z-]*:\S+$/;
/** A method name, for method-scoped grants. */
export const METHOD = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
/** Text shaped like an email address (`@collective/name` is not). */
export const EMAIL = /[^\s@:/]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/;
/** Text naming a home folder. */
export const HOME_PATH = /\/Users\/|\/home\/|~\/|^~|[A-Za-z]:\\Users\\/i;

/** A matrix file that can't be used; the message never holds its values. */
export class MatrixError extends Error {
  /** @param message what is wrong, by field and position */
  constructor(message: string) {
    super(message);
    this.name = "MatrixError";
  }
}

/** One cell of the matrix. */
export interface Cell {
  /** The test login's id, checked as `user:ID`. */
  login: string;
  /** The action. */
  action: Action;
  /** The resource, as written in the matrix. */
  resource: string;
  /** The method, for method-scoped grants, or null. */
  method: string | null;
}

/** The matrix, made into cells, and the expectations by cell. */
export interface Matrix {
  /** Every cell, logins first, then actions, then resources. */
  cells: Cell[];
  /** Each expectation, by `cellKey`. */
  expected: Map<string, "allow" | "deny">;
}

/** The key of one cell, to join an expectation to it. */
export function cellKey(c: Cell): string {
  return JSON.stringify([c.login, c.action, c.resource, c.method]);
}

const loginId = z.string().transform((s) => s.replace(/^user:/, "")).refine(
  (s) => LOGIN.test(s),
  "must be a test login's id: letters, digits, dots, hyphens and underscores, starting with a letter or digit",
);
/** The longest resource or method a matrix may name. */
export const MAX_NAME = 500;

const resourceText = z.string().max(MAX_NAME).pipe(
  z.string()
    .refine(
      (s) => RESOURCE.test(s),
      "must be a swamp resource, KIND:PATTERN, such as workflow:@acme/deploy",
    )
    .refine(
      (s) => !EMAIL.test(s),
      "holds what looks like an email address; use a made-up name",
    )
    .refine((s) => !HOME_PATH.test(s), "holds a home folder path"),
);
const methodName = z.string().max(MAX_NAME).pipe(
  z.string().refine(
    (s) => METHOD.test(s),
    "must be a method name: letters, digits, dots, hyphens and underscores, starting with a letter or digit",
  ),
);

const ResourceEntry = z.preprocess(
  (v) => typeof v === "string" ? { on: v } : v,
  z.strictObject({ on: resourceText, method: methodName.optional() }),
);

const Expectation = z.strictObject({
  login: loginId,
  action: z.enum(ACTIONS),
  resource: resourceText,
  method: methodName.optional(),
  effect: z.enum(["allow", "deny"]),
});

const MatrixFile = z.strictObject({
  logins: z.array(loginId).min(1).max(50),
  actions: z.array(z.enum(ACTIONS)).min(1).max(ACTIONS.length),
  resources: z.array(ResourceEntry).min(1).max(50),
  // More expectations than cells must repeat one or name no cell.
  expect: z.array(Expectation).max(MAX_CELLS).optional(),
});

/** Where an issue is, as `resources[1].on`. */
function where(path: PropertyKey[]): string {
  let out = "";
  for (const p of path) {
    out += typeof p === "number" ? `[${p}]` : (out ? "." : "") + String(p);
  }
  return out;
}

/** Every distinct string in a value that has passed the schema. */
function strings(v: unknown, out = new Set<string>()): Set<string> {
  if (typeof v === "string") out.add(v);
  else if (Array.isArray(v)) { for (const x of v) strings(x, out); }
  else if (v && typeof v === "object") {
    for (const x of Object.values(v)) strings(x, out);
  }
  return out;
}

function firstDuplicate(keys: string[]): number {
  const seen = new Set<string>();
  for (const [i, k] of keys.entries()) {
    if (seen.has(k)) return i;
    seen.add(k);
  }
  return -1;
}

/**
 * Reads the matrix file's text (YAML or JSON) into cells and expectations.
 * Throws a MatrixError naming the first problem by field and position. With
 * `token`, a matrix that holds it once read (a YAML escape included) is
 * refused too.
 */
export function parseMatrix(text: string, token?: string): Matrix {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch {
    throw new MatrixError(
      "The matrix file is not valid YAML or JSON.",
    );
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new MatrixError(
      "The matrix file must hold logins, actions and resources.",
    );
  }
  const parsed = MatrixFile.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const msg = issue.code === "custom" ? issue.message : describe(issue);
    const at = where(issue.path);
    throw new MatrixError(
      at ? `The matrix file's ${at} ${msg}.` : `The matrix file ${msg}.`,
    );
  }
  const m = parsed.data;
  // Only after the schema has passed: its output holds nothing but short
  // strings in known places, so it has no alias loop. Each string is searched
  // once, however often an alias repeats it.
  if (token && [...strings(m)].some((t) => holdsToken(t, token))) {
    throw new MatrixError(
      "The matrix file contains the admin token; take it out.",
    );
  }
  const resources = m.resources.map((r) => ({
    on: r.on,
    method: r.method ?? null,
  }));
  const dupLogin = firstDuplicate(m.logins);
  if (dupLogin >= 0) {
    throw new MatrixError(
      `The matrix file's logins[${dupLogin}] is listed twice.`,
    );
  }
  const dupAction = firstDuplicate(m.actions);
  if (dupAction >= 0) {
    throw new MatrixError(
      `The matrix file's actions[${dupAction}] is listed twice.`,
    );
  }
  const dupResource = firstDuplicate(
    resources.map((r) => JSON.stringify([r.on, r.method])),
  );
  if (dupResource >= 0) {
    throw new MatrixError(
      `The matrix file's resources[${dupResource}] is listed twice.`,
    );
  }
  const count = m.logins.length * m.actions.length * resources.length;
  if (count > MAX_CELLS) {
    throw new MatrixError(
      `The matrix has ${count} cells; at most ${MAX_CELLS} are checked in one run.`,
    );
  }
  const cells: Cell[] = [];
  for (const login of m.logins) {
    for (const action of m.actions) {
      for (const r of resources) {
        cells.push({ login, action, resource: r.on, method: r.method });
      }
    }
  }
  const keys = new Set(cells.map(cellKey));
  const expected = new Map<string, "allow" | "deny">();
  for (const [i, e] of (m.expect ?? []).entries()) {
    const key = cellKey({
      login: e.login,
      action: e.action,
      resource: e.resource,
      method: e.method ?? null,
    });
    if (!keys.has(key)) {
      throw new MatrixError(
        `The matrix file's expect[${i}] names no cell of the matrix: its login, action, resource and method must be listed above.`,
      );
    }
    if (expected.has(key)) {
      throw new MatrixError(
        `The matrix file's expect[${i}] is a second expectation for one cell.`,
      );
    }
    expected.set(key, e.effect);
  }
  return { cells, expected };
}

/** A zod issue in words that never repeat the value. */
function describe(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case "invalid_value":
      return "is not one of the values allowed here";
    case "invalid_type":
      return issue.expected === "array"
        ? "must be a list"
        : issue.expected === "object" && issue.path[0] === "expect"
        ? "must be an object with login, action, resource and effect"
        : issue.expected === "object"
        ? "must be a resource or an object"
        : issue.expected === "string"
        ? "must be text"
        : "is not of the right kind";
    case "too_small":
      return "has too few entries";
    case "too_big":
      return issue.origin === "string" ? "is too long" : "has too many entries";
    case "unrecognized_keys":
      return "has a key it doesn't take";
    default:
      return "is not valid";
  }
}

/**
 * Checks the matrixFile input: a relative path inside the repo, naming no
 * one. Returns it as given; throws a MatrixError otherwise.
 */
export function checkMatrixPath(path: string): string {
  if (path.trim() === "") throw new MatrixError("matrixFile is empty.");
  if (
    path.startsWith("/") || path.startsWith("\\") || /^[A-Za-z]:/.test(path) ||
    path.startsWith("~")
  ) {
    throw new MatrixError(
      "matrixFile must be a path relative to the repo, not an absolute one.",
    );
  }
  if (path.split(/[\\/]/).includes("..")) {
    throw new MatrixError("matrixFile must stay inside the repo (no ..).");
  }
  if (EMAIL.test(path) || HOME_PATH.test(path)) {
    throw new MatrixError(
      "matrixFile holds what looks like an email address or a home folder.",
    );
  }
  return path;
}
