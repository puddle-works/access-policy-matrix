/**
 * The stored result: each cell's outcome against its expectation, the
 * mismatches, the counts, the verdict and a one-line summary; and the scrub
 * that keeps the admin token out of everything stored, logged or thrown.
 *
 * @module
 */
import type { Action } from "./matrix.ts";
import type { Kind } from "./serve.ts";

/** One checked cell, as stored. */
export interface Item {
  /** The test login's id. */
  login: string;
  /** The action. */
  action: Action;
  /** The resource, as written in the matrix. */
  resource: string;
  /** The method, or null. */
  method: string | null;
  /** swamp's decision, `error` when the check failed, or `not-checked` after a stop. */
  decision: "allow" | "deny" | "error" | "not-checked";
  /** How many grants matched, for an allow or a deny; else null. */
  matchingGrants: number | null;
  /** Why the check failed, with a fixed reason; else null. */
  error: { kind: Kind; reason: string } | null;
  /** The expected decision, or null when none was given. */
  expected: "allow" | "deny" | null;
  /** How the decision compares with the expectation. */
  outcome: "match" | "mismatch" | "not-checked" | "no-expectation";
}

/** One decision that differs from its expectation. */
export interface Mismatch {
  /** The test login's id. */
  login: string;
  /** The action. */
  action: Action;
  /** The resource. */
  resource: string;
  /** The method, or null. */
  method: string | null;
  /** What was expected. */
  expected: "allow" | "deny";
  /** What swamp decided. */
  actual: "allow" | "deny";
}

/** The counts of one run. */
export interface Counts {
  /** Every cell. */
  cells: number;
  /** Cells allowed. */
  allow: number;
  /** Cells denied. */
  deny: number;
  /** Cells whose check failed. */
  errors: number;
  /** Cells left after a check that stopped the run. */
  notChecked: number;
  /** Cells with an expectation. */
  expectations: number;
  /** Cells whose decision differs from its expectation. */
  mismatches: number;
}

/** The overall verdict. */
export type Verdict = "as-expected" | "mismatches-found" | "checks-failed";

/** What a run's cells add up to. */
export interface Summary {
  /** Each mismatch, in matrix order. */
  mismatches: Mismatch[];
  /** The counts. */
  counts: Counts;
  /** checks-failed when any cell failed or was not checked; else mismatches-found when any mismatch; else as-expected. */
  verdict: Verdict;
  /** One plain line. */
  summary: string;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Adds up the cells of one run. */
export function summarise(items: Item[]): Summary {
  const mismatches: Mismatch[] = [];
  const counts: Counts = {
    cells: items.length,
    allow: 0,
    deny: 0,
    errors: 0,
    notChecked: 0,
    expectations: 0,
    mismatches: 0,
  };
  for (const c of items) {
    if (c.decision === "allow") counts.allow++;
    else if (c.decision === "deny") counts.deny++;
    else if (c.decision === "error") counts.errors++;
    else counts.notChecked++;
    if (c.expected) counts.expectations++;
    if (
      c.outcome === "mismatch" && c.expected &&
      (c.decision === "allow" || c.decision === "deny")
    ) {
      mismatches.push({
        login: c.login,
        action: c.action,
        resource: c.resource,
        method: c.method,
        expected: c.expected,
        actual: c.decision,
      });
    }
  }
  counts.mismatches = mismatches.length;
  const verdict: Verdict = counts.errors + counts.notChecked > 0
    ? "checks-failed"
    : mismatches.length > 0
    ? "mismatches-found"
    : "as-expected";
  let line = `${
    plural(counts.cells, "cell", "cells")
  }: ${counts.allow} allow, ${counts.deny} deny`;
  if (counts.errors) line += `, ${plural(counts.errors, "error", "errors")}`;
  if (counts.notChecked) line += `, ${counts.notChecked} not checked`;
  line += counts.expectations === 0
    ? "; no expectations given."
    : `; ${plural(counts.mismatches, "mismatch", "mismatches")} of ${
      plural(counts.expectations, "expectation", "expectations")
    }.`;
  return { mismatches, counts, verdict, summary: line };
}

/** A token's secret: what follows its first dot, when that is 8 characters or more. */
export function secretPart(token: string): string | null {
  const i = token.indexOf(".");
  const s = i >= 0 ? token.slice(i + 1) : "";
  return s.length >= 8 ? s : null;
}

/**
 * The texts to keep out: the token and its secret, each when it is 8
 * characters or more. A real swamp token is a name, a dot and 64 characters;
 * a shorter text is no secret, and hiding it would hide ordinary words.
 */
function secretTexts(token: string): string[] {
  return [token, secretPart(token)].filter((p): p is string =>
    p !== null && p.length >= 8
  );
}

/** Whether `text` holds the token or its secret. */
export function holdsToken(text: string, token: string): boolean {
  return secretTexts(token).some((p) => text.includes(p));
}

/** A scrub that writes `(hidden)` in place of the token and its secret. */
export function scrubber(token: string): (text: string) => string {
  const parts = secretTexts(token);
  return (text) => {
    let out = text;
    for (const p of parts) out = out.split(p).join("(hidden)");
    return out;
  };
}

/** Applies a scrub to every string in a value, keys included. */
export function scrubDeep<T>(value: T, scrub: (s: string) => string): T {
  if (typeof value === "string") return scrub(value) as T;
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, scrub)) as T;
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[scrub(k)] = scrubDeep(v, scrub);
    }
    return out as T;
  }
  return value;
}
