/**
 * Tests of `run` and the `run` method against the fixture serve: the
 * acceptance criteria AC1 to AC3, the serve guard, the errors that stop a run
 * and the environment swamp gets.
 *
 * @module
 */
import { assertEquals, assertRejects } from "jsr:@std/assert@1.0.19";
import { io, type Item, model, run } from "./access_policy_matrix.ts";
import {
  checkKey,
  type FixtureServe,
  fixtureServe,
  flag,
  REPLIES,
} from "./testdata/fixture_serve.ts";
import type { RunSwamp } from "./_lib/serve.ts";

/** A made-up token in swamp's `<name>.<secret>` shape. */
const TOKEN = "t-admin." + "made-up-".repeat(8);
const SECRET = TOKEN.slice(TOKEN.indexOf(".") + 1);
const SERVER = "ws://127.0.0.1:19391";
const SETTINGS = { serverUrl: SERVER, adminToken: TOKEN };

const MATRIX_2X2X2 = `
logins: [alice, bob]
actions: [read, run]
resources:
  - workflow:@example/deploy
  - on: behavior:portfolio
    method: record
`;

/** The fixture's policy for the 2x2x2 matrix. */
const ALLOW = {
  [checkKey("user:alice", "read", "workflow:@example/deploy", null)]: 1,
  [checkKey("user:alice", "run", "behavior:portfolio", "record")]: 2,
  [checkKey("user:bob", "read", "workflow:@example/deploy", null)]: 1,
};

/** A repo folder holding `matrix.yaml`, with `io` pointed at it and `serve`. */
async function setUp(
  matrix: string,
  serve: FixtureServe,
  env: Record<string, string> = { PATH: "/bin", HOME: "/h" },
): Promise<{ repo: string; restore: () => void; temps: string[] }> {
  const repo = await Deno.makeTempDir({ prefix: "apm-test-" });
  await Deno.writeTextFile(`${repo}/matrix.yaml`, matrix);
  const saved = { ...io };
  const temps: string[] = [];
  io.runSwamp = serve.runSwamp;
  io.repoDir = repo;
  io.env = () => env;
  io.makeTempDir = async () => {
    const d = await Deno.makeTempDir({ prefix: "apm-token-" });
    temps.push(d);
    return d;
  };
  return {
    repo,
    temps,
    restore: () => Object.assign(io, saved),
  };
}

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.lstat(path);
    return true;
  } catch {
    return false;
  }
}

Deno.test("AC1: every cell of a 2x2x2 matrix is stored with what swamp's check returns for it", async () => {
  const serve = fixtureServe({ allow: ALLOW });
  const t = await setUp(MATRIX_2X2X2, serve);
  try {
    const items = await run({ matrixFile: "matrix.yaml" }, SETTINGS);
    assertEquals(items.length, 8);
    assertEquals(serve.calls.length, 8);
    for (const [i, call] of serve.calls.entries()) {
      const want = serve.answer(call.args);
      const body = JSON.parse(want.stdout);
      assertEquals(items[i].decision, body.effect, `cell ${i}`);
      assertEquals(
        items[i].matchingGrants,
        body.matchingGrants.length,
        `cell ${i}`,
      );
      assertEquals(`user:${items[i].login}`, flag(call.args, "--subject"));
      assertEquals(items[i].action, flag(call.args, "--action"));
      assertEquals(items[i].resource, flag(call.args, "--on"));
      assertEquals(items[i].method, flag(call.args, "--method"));
    }
    assertEquals(
      items.map((c) => c.decision),
      ["allow", "deny", "deny", "allow", "allow", "deny", "deny", "deny"],
    );
    const tokenFile = flag(serve.calls[0].args, "--token-file")!;
    assertEquals(serve.calls[0].args, [
      "access",
      "check",
      "--subject",
      "user:alice",
      "--action",
      "read",
      "--on",
      "workflow:@example/deploy",
      "--server",
      SERVER,
      "--token-file",
      tokenFile,
      "--json",
    ]);
    assertEquals(serve.calls[1].args.slice(8, 10), ["--method", "record"]);
    assertEquals(serve.calls[0].args.includes("--method"), false);
    for (const c of items) {
      assertEquals(c.expected, null);
      assertEquals(c.outcome, "no-expectation");
      assertEquals(c.error, null);
    }
  } finally {
    t.restore();
  }
});

Deno.test("AC1: the run method stores one dated result with counts and a verdict", async () => {
  const serve = fixtureServe({ allow: ALLOW });
  const t = await setUp(MATRIX_2X2X2, serve);
  try {
    const writes: Array<{ spec: string; data: Record<string, unknown> }> = [];
    const logs: string[] = [];
    const log = (m: string, p?: Record<string, unknown>) =>
      logs.push(m + " " + JSON.stringify(p ?? {}));
    await model.methods.run.execute({ matrixFile: "matrix.yaml" }, {
      globalArgs: SETTINGS,
      repoDir: t.repo,
      logger: { info: log, warn: log },
      writeResource: (spec, name, data) => {
        writes.push({ spec, data });
        return Promise.resolve({ name });
      },
    });
    assertEquals(writes.length, 1);
    assertEquals(writes[0].spec, "result");
    const r = writes[0].data as Record<string, unknown>;
    assertEquals(model.resources.result.schema.safeParse(r).success, true);
    assertEquals(r.counts, {
      cells: 8,
      allow: 3,
      deny: 5,
      errors: 0,
      notChecked: 0,
      expectations: 0,
      mismatches: 0,
    });
    assertEquals(r.verdict, "as-expected");
    assertEquals(r.summary, "8 cells: 3 allow, 5 deny; no expectations given.");
    assertEquals(typeof r.ranAt, "string");
    assertEquals(JSON.stringify(r).includes(SERVER), false);
    assertEquals(JSON.stringify(r).includes("127.0.0.1"), false);
  } finally {
    t.restore();
  }
});

Deno.test("AC2: a cell whose decision differs from its expectation is a mismatch with its login, action and resource", async () => {
  const serve = fixtureServe({ allow: ALLOW });
  const t = await setUp(
    MATRIX_2X2X2 + `
expect:
  - {login: alice, action: read, resource: workflow:@example/deploy, effect: allow}
  - {login: alice, action: run, resource: behavior:portfolio, method: record, effect: deny}
  - {login: bob, action: read, resource: workflow:@example/deploy, effect: allow}
  - {login: bob, action: run, resource: workflow:@example/deploy, effect: allow}
`,
    serve,
  );
  try {
    const writes: Array<Record<string, unknown>> = [];
    await model.methods.run.execute({ matrixFile: "matrix.yaml" }, {
      globalArgs: SETTINGS,
      repoDir: t.repo,
      writeResource: (_s, name, data) => {
        writes.push(data);
        return Promise.resolve({ name });
      },
    });
    const r = writes[0];
    assertEquals(r.mismatches, [
      {
        login: "alice",
        action: "run",
        resource: "behavior:portfolio",
        method: "record",
        expected: "deny",
        actual: "allow",
      },
      {
        login: "bob",
        action: "run",
        resource: "workflow:@example/deploy",
        method: null,
        expected: "allow",
        actual: "deny",
      },
    ]);
    const items = r.items as Item[];
    assertEquals(
      items.map((c) => c.outcome),
      [
        "match",
        "no-expectation",
        "no-expectation",
        "mismatch",
        "match",
        "no-expectation",
        "mismatch",
        "no-expectation",
      ],
    );
    assertEquals(items[3].expected, "deny");
    assertEquals(r.verdict, "mismatches-found");
    assertEquals(
      (r.counts as Record<string, number>).expectations,
      4,
    );
    assertEquals(
      r.summary,
      "8 cells: 3 allow, 5 deny; 2 mismatches of 4 expectations.",
    );
  } finally {
    t.restore();
  }
});

Deno.test("AC3: no token value appears in the output, the stored result, the logs or what swamp is given", async () => {
  const leaky: RunSwamp = (args, opts) => {
    const r = serveAll.runSwamp(args, opts);
    return r.then((reply) => ({
      ...reply,
      stdout: reply.stdout.replace(
        '"subject"',
        `"echo": "${TOKEN} ${SECRET}", "subject"`,
      ),
      stderr: reply.stderr + `{"error": "token ${TOKEN} and ${SECRET}"}`,
    }));
  };
  const serveAll = fixtureServe({ allow: ALLOW });
  const t = await setUp(MATRIX_2X2X2, { ...serveAll, runSwamp: leaky });
  try {
    const writes: Array<Record<string, unknown>> = [];
    const logs: string[] = [];
    const log = (m: string, p?: Record<string, unknown>) =>
      logs.push(m + " " + JSON.stringify(p ?? {}));
    const out = await model.methods.run.execute({ matrixFile: "matrix.yaml" }, {
      globalArgs: SETTINGS,
      repoDir: t.repo,
      logger: { info: log, warn: log },
      writeResource: (_s, name, data) => {
        writes.push(data);
        return Promise.resolve({ name });
      },
    });
    const all = JSON.stringify({ out, writes, logs });
    assertEquals(all.includes(TOKEN), false);
    assertEquals(all.includes(SECRET), false);
    for (const call of serveAll.calls) {
      assertEquals(JSON.stringify(call).includes(SECRET), false);
    }
    const tokenFile = flag(serveAll.calls[0].args, "--token-file")!;
    assertEquals(await exists(tokenFile), false);
    for (const d of t.temps) assertEquals(await exists(d), false);
  } finally {
    t.restore();
  }
});

Deno.test("AC3: the token is written only to a 0600 file in a 0700 folder, read by swamp while it runs", async () => {
  let seen = "";
  let modes: [number, number] = [0, 0];
  const serve = fixtureServe({ allow: ALLOW });
  const watching: RunSwamp = async (args, opts) => {
    const file = flag(args, "--token-file")!;
    seen = await Deno.readTextFile(file);
    modes = [
      (await Deno.stat(file)).mode! & 0o777,
      (await Deno.stat(opts.cwd)).mode! & 0o777,
    ];
    assertEquals(file.startsWith(opts.cwd + "/"), true);
    return serve.runSwamp(args, opts);
  };
  const t = await setUp(MATRIX_2X2X2, { ...serve, runSwamp: watching });
  try {
    await run({ matrixFile: "matrix.yaml" }, SETTINGS);
    assertEquals(seen, TOKEN);
    if (Deno.build.os !== "windows") assertEquals(modes, [0o600, 0o700]);
  } finally {
    t.restore();
  }
});

Deno.test("AC3: the token file is removed after a run that throws and one that is stopped", async () => {
  for (
    const [name, reply] of [
      ["throws", () => Promise.reject(new Error(`boom ${TOKEN}`))],
      ["stopped", () => Promise.resolve(REPLIES.unknownToken())],
    ] as const
  ) {
    const serve = fixtureServe();
    let file = "";
    const t = await setUp(MATRIX_2X2X2, {
      ...serve,
      runSwamp: (args) => {
        file = flag(args, "--token-file")!;
        return reply();
      },
    });
    try {
      if (name === "throws") {
        const e = await assertRejects(() =>
          run({ matrixFile: "matrix.yaml" }, SETTINGS)
        );
        assertEquals(String(e).includes(TOKEN), false);
        assertEquals(String(e).includes(SECRET), false);
      } else {
        const items = await run({ matrixFile: "matrix.yaml" }, SETTINGS);
        assertEquals(items[0].error?.kind, "unauthorized");
      }
      assertEquals(file !== "", true);
      assertEquals(await exists(file), false, name);
      for (const d of t.temps) assertEquals(await exists(d), false, name);
    } finally {
      t.restore();
    }
  }
});

Deno.test("AC3: a matrix file holding the token or its secret is refused before any check, without echoing it", async () => {
  for (const held of [TOKEN, SECRET]) {
    const serve = fixtureServe();
    const t = await setUp(
      `logins: [alice]\nactions: [read]\nresources: ['workflow:${held}']\n`,
      serve,
    );
    try {
      const e = await assertRejects(() =>
        run({ matrixFile: "matrix.yaml" }, SETTINGS)
      );
      assertEquals(String(e).includes("admin token"), true);
      assertEquals(String(e).includes(SECRET), false);
      assertEquals(serve.calls.length, 0);
      assertEquals(t.temps.length, 0);
    } finally {
      t.restore();
    }
  }
});

Deno.test("AC3: a matrix file holding the token in a YAML escape is refused by run, before any check", async () => {
  const serve = fixtureServe();
  const escaped = "\\x74" + TOKEN.slice(1);
  const t = await setUp(
    `logins: [alice]\nactions: [read]\nresources: ["workflow:${escaped}"]\n`,
    serve,
  );
  try {
    const e = await assertRejects(() =>
      run({ matrixFile: "matrix.yaml" }, SETTINGS)
    );
    assertEquals(String(e).includes("admin token"), true);
    assertEquals(String(e).includes(SECRET), false);
    assertEquals(serve.calls.length, 0);
    assertEquals(t.temps.length, 0);
  } finally {
    t.restore();
  }
});

Deno.test("a serve that is not on this computer is refused before anything runs", async () => {
  for (
    const url of [
      "ws://192.0.2.1:9090",
      "wss://127.0.0.1:9090",
      "ws://example.com:9090",
    ]
  ) {
    const serve = fixtureServe();
    const t = await setUp(MATRIX_2X2X2, serve);
    try {
      const writes: unknown[] = [];
      const e = await assertRejects(() =>
        model.methods.run.execute({ matrixFile: "matrix.yaml" }, {
          globalArgs: { serverUrl: url, adminToken: TOKEN },
          repoDir: t.repo,
          writeResource: (_s, name, data) => {
            writes.push(data);
            return Promise.resolve({ name });
          },
        })
      );
      assertEquals(String(e).includes(url), false);
      assertEquals(serve.calls.length, 0);
      assertEquals(writes.length, 0);
      assertEquals(t.temps.length, 0);
    } finally {
      t.restore();
    }
  }
});

Deno.test("a bad matrix path or file is refused before anything runs", async () => {
  for (
    const [path, text] of [
      ["/etc/hosts", null],
      ["../matrix.yaml", null],
      ["missing.yaml", null],
      ["matrix.yaml", "logins: [alice\n"],
    ] as const
  ) {
    const serve = fixtureServe();
    const t = await setUp(text ?? MATRIX_2X2X2, serve);
    try {
      await assertRejects(() => run({ matrixFile: path }, SETTINGS));
      assertEquals(serve.calls.length, 0, path);
      assertEquals(t.temps.length, 0, path);
    } finally {
      t.restore();
    }
  }
});

Deno.test({
  name: "a matrix file that can't be read is refused plainly, without its path",
  ignore: Deno.build.os === "windows",
  fn: async () => {
    const serve = fixtureServe();
    const t = await setUp(MATRIX_2X2X2, serve);
    await Deno.chmod(`${t.repo}/matrix.yaml`, 0o000);
    try {
      // Root reads any file: then there is nothing to refuse.
      if (
        await Deno.readTextFile(`${t.repo}/matrix.yaml`).then(
          () => true,
          () => false,
        )
      ) return;
      const e = await assertRejects(() =>
        run({ matrixFile: "matrix.yaml" }, SETTINGS)
      );
      assertEquals((e as Error).message, "matrixFile can't be read.");
      assertEquals(String(e).includes(t.repo), false);
      assertEquals(serve.calls.length, 0);
      assertEquals(t.temps.length, 0);
    } finally {
      await Deno.chmod(`${t.repo}/matrix.yaml`, 0o600);
      t.restore();
    }
  },
});

Deno.test("a matrix file reached through a symlink out of the repo is refused", async () => {
  const outside = await Deno.makeTempDir({ prefix: "apm-out-" });
  await Deno.writeTextFile(`${outside}/m.yaml`, MATRIX_2X2X2);
  const serve = fixtureServe();
  const t = await setUp(MATRIX_2X2X2, serve);
  try {
    await Deno.symlink(`${outside}/m.yaml`, `${t.repo}/link.yaml`);
    await assertRejects(() => run({ matrixFile: "link.yaml" }, SETTINGS));
    assertEquals(serve.calls.length, 0);
  } finally {
    t.restore();
    await Deno.remove(outside, { recursive: true });
  }
});

Deno.test("an admin token on two lines, or empty, is refused", async () => {
  for (const bad of ["a.b\nc", "  "]) {
    const serve = fixtureServe();
    const t = await setUp(MATRIX_2X2X2, serve);
    try {
      const e = await assertRejects(() =>
        run({ matrixFile: "matrix.yaml" }, {
          serverUrl: SERVER,
          adminToken: bad,
        })
      );
      assertEquals(String(e).includes("adminToken"), true);
      assertEquals(serve.calls.length, 0);
    } finally {
      t.restore();
    }
  }
});

Deno.test("an error that makes every later check fail stops the run after the first cell", async () => {
  const stopping = [
    ["notSignedIn", "not-signed-in"],
    ["notAdmin", "unauthorized"],
    ["unknownToken", "unauthorized"],
    ["unreachable", "unreachable"],
    ["timeout", "timeout"],
  ] as const;
  for (const [reply, kind] of stopping) {
    const serve = fixtureServe({ override: () => REPLIES[reply]() });
    const t = await setUp(
      MATRIX_2X2X2 +
        "expect:\n  - {login: bob, action: run, resource: workflow:@example/deploy, effect: allow}\n",
      serve,
    );
    try {
      const writes: Array<Record<string, unknown>> = [];
      await model.methods.run.execute({ matrixFile: "matrix.yaml" }, {
        globalArgs: SETTINGS,
        repoDir: t.repo,
        writeResource: (_s, name, data) => {
          writes.push(data);
          return Promise.resolve({ name });
        },
      });
      assertEquals(serve.calls.length, 1, reply);
      const items = writes[0].items as Item[];
      assertEquals(items[0].decision, "error");
      assertEquals(items[0].error?.kind, kind);
      assertEquals(
        items.slice(1).every((c) => c.decision === "not-checked"),
        true,
      );
      assertEquals(items[6].outcome, "not-checked");
      assertEquals(items[7].outcome, "no-expectation");
      assertEquals(writes[0].verdict, "checks-failed");
      assertEquals((writes[0].counts as Record<string, number>).notChecked, 7);
      assertEquals(writes[0].mismatches, []);
      const text = JSON.stringify(writes[0]);
      assertEquals(text.includes("Could not connect"), false);
      assertEquals(text.includes("swamp-club.com"), false);
      assertEquals(text.includes("server-login"), false);
    } finally {
      t.restore();
    }
  }
});

Deno.test("an error on one cell is kept for that cell and the others are still checked", async () => {
  const serve = fixtureServe({
    allow: ALLOW,
    override: (_args, n) =>
      n === 2
        ? REPLIES.invalidResource()
        : n === 3
        ? REPLIES.invalidAction()
        : null,
  });
  const t = await setUp(MATRIX_2X2X2, serve);
  try {
    const items = await run({ matrixFile: "matrix.yaml" }, SETTINGS);
    assertEquals(serve.calls.length, 8);
    assertEquals(items[1].error, {
      kind: "invalid-resource",
      reason: "swamp does not accept this resource.",
    });
    assertEquals(items[2].error?.kind, "invalid-action");
    assertEquals(items[1].matchingGrants, null);
    assertEquals(items[0].decision, "allow");
    assertEquals(JSON.stringify(items).includes("nonsense"), false);
  } finally {
    t.restore();
  }
});

Deno.test("swamp runs in the temporary folder with only the path, home, temp folder, its sign-in and telemetry off", async () => {
  const serve = fixtureServe({ allow: ALLOW });
  const t = await setUp(MATRIX_2X2X2, serve, {
    PATH: "/bin",
    HOME: "/h",
    SWAMP_API_KEY: "k",
    SWAMP_SIGNIN_TOKEN: "s",
    SWAMP_SERVER_TOKEN: "leak",
    SWAMP_SERVE_URL: "ws://192.0.2.1:1",
    SWAMP_REPO_DIR: "/r",
  });
  try {
    await run({ matrixFile: "matrix.yaml" }, SETTINGS);
    for (const c of serve.calls) {
      assertEquals(c.env, {
        PATH: "/bin",
        HOME: "/h",
        SWAMP_API_KEY: "k",
        SWAMP_SIGNIN_TOKEN: "s",
        SWAMP_NO_TELEMETRY: "1",
      });
      assertEquals(c.cwd, t.temps[0]);
      assertEquals(c.timeoutMs, 10_000);
      assertEquals(c.args.slice(0, 2), ["access", "check"]);
    }
  } finally {
    t.restore();
  }
});
