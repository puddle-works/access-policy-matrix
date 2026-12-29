/**
 * Tests for reading and checking the matrix file.
 *
 * @module
 */
import { assertEquals, assertThrows } from "jsr:@std/assert@1.0.19";
import {
  cellKey,
  checkMatrixPath,
  MatrixError,
  parseMatrix,
} from "./_lib/matrix.ts";

// Home folder paths, built from parts so this file holds none for the
// visibility check to find.
const HOME_MAC = ["", "Users", "someone", ""].join("/");
const HOME_LINUX = ["", "home", "someone", ""].join("/");
const HOME_WIN = ["C:", "Users", "someone"].join("\\");

const BASE = `
logins: [alice, bob]
actions: [read, run]
resources:
  - workflow:@example/deploy
  - on: behavior:portfolio
    method: record
`;

Deno.test("a matrix makes one cell per login, action and resource, in order", () => {
  const m = parseMatrix(BASE);
  assertEquals(
    m.cells.map((c) => [c.login, c.action, c.resource, c.method]),
    [
      ["alice", "read", "workflow:@example/deploy", null],
      ["alice", "read", "behavior:portfolio", "record"],
      ["alice", "run", "workflow:@example/deploy", null],
      ["alice", "run", "behavior:portfolio", "record"],
      ["bob", "read", "workflow:@example/deploy", null],
      ["bob", "read", "behavior:portfolio", "record"],
      ["bob", "run", "workflow:@example/deploy", null],
      ["bob", "run", "behavior:portfolio", "record"],
    ],
  );
  assertEquals(m.expected.size, 0);
});

Deno.test("JSON is read as well as YAML", () => {
  const m = parseMatrix(
    JSON.stringify({
      logins: ["alice"],
      actions: ["read"],
      resources: ["workflow:@example/deploy"],
    }),
  );
  assertEquals(m.cells.length, 1);
});

Deno.test("a login given as user:ID is taken as ID", () => {
  const m = parseMatrix(
    "logins: [user:alice]\nactions: [read]\nresources: [workflow:x]\n",
  );
  assertEquals(m.cells[0].login, "alice");
});

Deno.test("expectations are joined to their cells", () => {
  const m = parseMatrix(
    BASE + `
expect:
  - {login: alice, action: read, resource: workflow:@example/deploy, effect: allow}
  - {login: bob, action: run, resource: behavior:portfolio, method: record, effect: deny}
`,
  );
  assertEquals(
    m.expected.get(cellKey({
      login: "alice",
      action: "read",
      resource: "workflow:@example/deploy",
      method: null,
    })),
    "allow",
  );
  assertEquals(
    m.expected.get(cellKey({
      login: "bob",
      action: "run",
      resource: "behavior:portfolio",
      method: "record",
    })),
    "deny",
  );
  assertEquals(m.expected.size, 2);
});

Deno.test("valid swamp resources with a collective are accepted", () => {
  const m = parseMatrix(`
logins: [alice]
actions: [read]
resources:
  - workflow:@acme/*
  - behavior:@acme/name
  - access:swamp/apps/@puddleworks/capture
`);
  assertEquals(m.cells.length, 3);
});

/** Refused with a MatrixError whose message holds none of `secret`. */
function refused(text: string, ...secret: string[]): string {
  const e = assertThrows(() => parseMatrix(text), MatrixError);
  for (const s of secret) {
    assertEquals(e.message.includes(s), false, `message holds ${s}`);
  }
  return e.message;
}

Deno.test("bad matrices are refused with a plain message", () => {
  const cases: Array<[string, string]> = [
    [
      "bad action",
      "logins: [alice]\nactions: [fly]\nresources: [workflow:x]\n",
    ],
    [
      "login with @",
      "logins: [alice@example.com]\nactions: [read]\nresources: [workflow:x]\n",
    ],
    [
      "login starting -",
      "logins: [-x]\nactions: [read]\nresources: [workflow:x]\n",
    ],
    [
      "resource starting -",
      "logins: [alice]\nactions: [read]\nresources: ['--token=x']\n",
    ],
    [
      "method starting -",
      "logins: [alice]\nactions: [read]\nresources: [{on: 'workflow:x', method: '-m'}]\n",
    ],
    [
      "resource with no kind",
      "logins: [alice]\nactions: [read]\nresources: [deploy]\n",
    ],
    [
      "resource with a space",
      "logins: [alice]\nactions: [read]\nresources: ['workflow:a b']\n",
    ],
    [
      "unknown key",
      "logins: [alice]\nactions: [read]\nresources: [workflow:x]\ngrants: []\n",
    ],
    [
      "unknown key in a resource",
      "logins: [alice]\nactions: [read]\nresources: [{on: 'workflow:x', when: y}]\n",
    ],
    ["no logins", "logins: []\nactions: [read]\nresources: [workflow:x]\n"],
    [
      "duplicate login",
      "logins: [alice, alice]\nactions: [read]\nresources: [workflow:x]\n",
    ],
    [
      "duplicate login after user:",
      "logins: [alice, user:alice]\nactions: [read]\nresources: [workflow:x]\n",
    ],
    [
      "duplicate action",
      "logins: [alice]\nactions: [read, read]\nresources: [workflow:x]\n",
    ],
    [
      "duplicate resource",
      "logins: [alice]\nactions: [read]\nresources: [workflow:x, {on: 'workflow:x'}]\n",
    ],
    ["not an object", "- alice\n"],
    ["bad YAML", "logins: [alice\n"],
    ["empty", ""],
  ];
  for (const [name, text] of cases) {
    const e = assertThrows(
      () => parseMatrix(text),
      MatrixError,
      undefined,
      name,
    );
    assertEquals(e.message.length > 0, true, name);
  }
});

Deno.test("refusals read as plain sentences", () => {
  const msg = (text: string) =>
    assertThrows(() => parseMatrix(text), MatrixError).message;
  assertEquals(
    msg(
      "logins: [alice]\nactions: [read]\nresources: [workflow:x]\nexpects: []\n",
    ),
    "The matrix file has a key it doesn't take.",
  );
  assertEquals(
    msg("logins: [alice]\nactions: [read]\nresources: [5]\n"),
    "The matrix file's resources[0] must be a resource or an object.",
  );
  assertEquals(
    msg("logins: alice\nactions: [read]\nresources: [workflow:x]\n"),
    "The matrix file's logins must be a list.",
  );
  assertEquals(
    msg("logins: [alice]\nactions: [read]\n"),
    "The matrix file's resources must be a list.",
  );
  assertEquals(
    msg("logins: [7]\nactions: [read]\nresources: [workflow:x]\n"),
    "The matrix file's logins[0] must be text.",
  );
  assertEquals(
    msg("logins: [alice]\nactions: [fly]\nresources: [workflow:x]\n"),
    "The matrix file's actions[0] is not one of the values allowed here.",
  );
  for (
    const text of [
      "logins: [alice]\nactions: [read]\nresources: [workflow:x]\ngrants: []\n",
      "logins: []\nactions: [read]\nresources: [workflow:x]\n",
      "logins: [-x]\nactions: [read]\nresources: [workflow:x]\n",
      "logins: [alice]\nactions: [read]\nresources: [{on: 'workflow:x', when: y}]\n",
    ]
  ) {
    const m = msg(text);
    assertEquals(
      /^The matrix file('s [a-z]+(\[\d+\])?(\.[a-z]+)?)? [a-z]/.test(m),
      true,
      m,
    );
    assertEquals(m.endsWith("."), true, m);
    assertEquals(/ a (object|array|string)|file's the/.test(m), false, m);
  }
});

Deno.test("a matrix holding the token in a YAML escape is refused once read", () => {
  const token = "t-admin." + "made-up-".repeat(8);
  const escaped = "\\x74" + token.slice(1);
  const e = assertThrows(
    () =>
      parseMatrix(
        `logins: [alice]\nactions: [read]\nresources: ["workflow:${escaped}"]\n`,
        token,
      ),
    MatrixError,
  );
  assertEquals(
    e.message,
    "The matrix file contains the admin token; take it out.",
  );
});

Deno.test("a matrix with a self-referencing alias is refused plainly, without echoing a key", () => {
  const token = "t-admin." + "made-up-".repeat(8);
  for (
    const text of [
      "logins: [alice]\nactions: [read]\nresources: [workflow:x]\nextra: &e {someone@example.com: *e}\n",
      "logins: [alice]\nactions: [read]\nresources: &r [workflow:x, *r]\n",
    ]
  ) {
    const e = assertThrows(() => parseMatrix(text, token), MatrixError);
    assertEquals(e.message.startsWith("The matrix file"), true, e.message);
    assertEquals(/someone|circular|circle/.test(e.message), false, e.message);
  }
});

Deno.test("a matrix of nested aliases is refused at once", () => {
  const token = "t-admin." + "made-up-".repeat(8);
  const lines = ["a0: &a0 [x, x, x, x, x, x, x, x, x, x]"];
  for (let i = 1; i < 12; i++) {
    lines.push(`a${i}: &a${i} [${Array(10).fill(`*a${i - 1}`).join(", ")}]`);
  }
  for (
    const tail of [
      "logins: [alice]\nactions: [read]\nresources: [workflow:x]\n",
      "logins: [*a11]\nactions: [read]\nresources: [workflow:x]\n",
    ]
  ) {
    const text = tail.startsWith("logins: [*")
      ? lines.join("\n").replace(/^a(\d+):/gm, "x$1:") + "\n" + tail
      : lines.join("\n") + "\n" + tail;
    const started = performance.now();
    assertThrows(() => parseMatrix(text, token), MatrixError);
    assertEquals(performance.now() - started < 1000, true);
  }
});

Deno.test("many expectations aliasing one long resource are refused at once, plainly", () => {
  const token = "t-admin." + "made-up-".repeat(8);
  const long = "workflow:" + "x".repeat(300_000);
  const text =
    `logins: [alice]\nactions: [read]\nresources: [&r "${long}"]\nexpect:\n` +
    "  - &e {login: alice, action: read, resource: *r, effect: allow}\n" +
    "  - *e\n".repeat(8000);
  const started = performance.now();
  const e = assertThrows(() => parseMatrix(text, token), MatrixError);
  assertEquals(performance.now() - started < 1000, true);
  assertEquals(
    /^The matrix file's [a-z]+\[\d+\](\.[a-z]+)? [a-z]/.test(e.message),
    true,
    e.message,
  );
  assertEquals(e.message.includes("xxxx"), false);
});

Deno.test("a resource or method over 500 characters is refused as too long", () => {
  const long = "workflow:" + "x".repeat(500);
  for (
    const [text, at] of [
      [
        `logins: [alice]\nactions: [read]\nresources: ["${long}"]\n`,
        "resources[0].on",
      ],
      [
        `logins: [alice]\nactions: [read]\nresources: [{on: "workflow:x", method: "${
          "m".repeat(501)
        }"}]\n`,
        "resources[0].method",
      ],
    ]
  ) {
    const e = assertThrows(() => parseMatrix(text), MatrixError);
    assertEquals(e.message, `The matrix file's ${at} is too long.`);
  }
});

Deno.test("an expectation that is not an object is named as one", () => {
  const e = assertThrows(
    () =>
      parseMatrix(
        "logins: [alice]\nactions: [read]\nresources: [workflow:x]\nexpect: [5]\n",
      ),
    MatrixError,
  );
  assertEquals(
    e.message,
    "The matrix file's expect[0] must be an object with login, action, resource and effect.",
  );
});

Deno.test("a pattern holding an email or a home path is refused, without echoing it", () => {
  for (
    const r of [
      "data:someone@example.com",
      `data:${HOME_MAC}x`,
      `data:${HOME_LINUX}x`,
      "data:~/x",
      `data:${HOME_WIN}`,
    ]
  ) {
    refused(
      `logins: [alice]\nactions: [read]\nresources: ['${r}']\n`,
      r.slice(5),
    );
  }
});

Deno.test("more than 1000 cells are refused before any check", () => {
  const logins = Array.from({ length: 50 }, (_, i) => `u${i}`);
  const resources = Array.from({ length: 3 }, (_, i) => `workflow:w${i}`);
  const msg = refused(
    JSON.stringify({
      logins,
      actions: ["read", "run", "write", "approve", "signal", "tag", "admin"],
      resources,
    }),
  );
  assertEquals(msg.includes("1000"), true);
});

Deno.test("an expectation for no cell, or two for one cell, is refused by its position", () => {
  const none = refused(
    BASE +
      "expect:\n  - {login: carol, action: read, resource: workflow:@example/deploy, effect: allow}\n",
    "carol",
  );
  assertEquals(none.includes("expect[0]"), true);
  const noMethod = refused(
    BASE +
      "expect:\n  - {login: alice, action: read, resource: behavior:portfolio, effect: allow}\n",
  );
  assertEquals(noMethod.includes("expect[0]"), true);
  const twice = refused(
    BASE + `expect:
  - {login: alice, action: read, resource: workflow:@example/deploy, effect: allow}
  - {login: alice, action: read, resource: workflow:@example/deploy, effect: deny}
`,
  );
  assertEquals(twice.includes("expect[1]"), true);
});

Deno.test("an expectation with an email or home path is refused, without echoing it", () => {
  for (const r of ["data:someone@example.com", `data:${HOME_MAC}x`]) {
    const msg = refused(
      BASE +
        `expect:\n  - {login: alice, action: read, resource: '${r}', effect: allow}\n`,
      r.slice(5),
    );
    assertEquals(msg.includes("expect[0]"), true);
  }
  refused(
    BASE +
      "expect:\n  - {login: alice, action: read, resource: workflow:x, effect: maybe}\n",
  );
});

Deno.test("the matrix path must stay inside the repo and name no one", () => {
  for (
    const p of [
      "/etc/matrix.yaml",
      "~/matrix.yaml",
      "../matrix.yaml",
      "a/../../matrix.yaml",
      "someone@example.com/matrix.yaml",
      "C:\\matrix.yaml",
      "",
    ]
  ) {
    assertThrows(() => checkMatrixPath(p), MatrixError, undefined, p);
  }
  assertEquals(
    checkMatrixPath("matrices/staging.yaml"),
    "matrices/staging.yaml",
  );
  assertEquals(checkMatrixPath("./m.yaml"), "./m.yaml");
});
