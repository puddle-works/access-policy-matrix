/**
 * AC1 against a real swamp serve: a throwaway serve this test starts itself,
 * from a scratch folder with a minimal `.swamp.yaml` (not `swamp repo init`,
 * which would add it to the user's workspace list), on a free port on this
 * computer, with made-up logins and two grants. `run` checks a 2x2x2 matrix
 * with the real `swamp`, and each stored decision is compared with
 * `swamp access check` run by the test itself.
 *
 * It needs `swamp` on the PATH, signed in to swamp-club, and is ignored when
 * swamp is not there or `CI` is set (CI's test job has only Deno, and its
 * publish job's swamp is signed in only for publishing). The serve is stopped
 * by its own child process and the folder removed, whatever happens. No token
 * is printed: the admin token goes straight from `swamp access token reveal`
 * into a 0600 file.
 *
 * @module
 */
import { assert, assertEquals } from "jsr:@std/assert@1.0.19";
import { io, run } from "./access_policy_matrix.ts";
import { childEnv, realSwamp } from "./_lib/serve.ts";

function swampOnPath(): boolean {
  try {
    const out = new Deno.Command("swamp", {
      args: ["--version"],
      stdout: "null",
      stderr: "null",
    }).outputSync();
    return out.success;
  } catch {
    return false;
  }
}

const IGNORE = Deno.env.get("CI") !== undefined || !swampOnPath();

/** Runs swamp in `cwd`; throws with only the exit code if it fails. */
async function swamp(
  cwd: string,
  args: string[],
  allowFail = false,
): Promise<{ code: number; stdout: string }> {
  const out = await new Deno.Command("swamp", {
    args,
    cwd,
    env: childEnv(Deno.env.toObject()),
    clearEnv: true,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!out.success && !allowFail) {
    throw new Error(`swamp ${args.slice(0, 3).join(" ")} exited ${out.code}`);
  }
  return { code: out.code, stdout: new TextDecoder().decode(out.stdout) };
}

function freePort(): number {
  const l = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const port = (l.addr as Deno.NetAddr).port;
  l.close();
  return port;
}

async function waitReady(port: number): Promise<void> {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/ready`);
      await r.body?.cancel();
      if (r.status === 200) return;
    } catch {
      // not up yet
    }
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error("the throwaway serve did not start within 30 seconds");
}

Deno.test({
  name:
    "AC1 (real serve): each stored decision matches what swamp's access check returns for it",
  ignore: IGNORE,
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const dir = await Deno.makeTempDir({ prefix: "apm-serve-" });
    const repo = `${dir}/repo`;
    const keys = `${dir}/keys`;
    await Deno.mkdir(repo);
    await Deno.mkdir(keys, { mode: 0o700 });
    await Deno.writeTextFile(
      `${repo}/.swamp.yaml`,
      `repoId: ${crypto.randomUUID()}\n`,
    );
    let serve: Deno.ChildProcess | null = null;
    const saved = { ...io };
    try {
      await swamp(repo, [
        "access",
        "token",
        "mint",
        "t-admin",
        "--principal",
        "user:test-admin",
        "--duration",
        "1d",
        "--json",
      ]);
      const revealed = await swamp(repo, [
        "access",
        "token",
        "reveal",
        "t-admin",
        "--yes",
        "--json",
      ]);
      const token: string = JSON.parse(revealed.stdout).token;
      assert(typeof token === "string" && token.includes("."));
      const tokenFile = `${keys}/admin`;
      await Deno.writeTextFile(tokenFile, token, { mode: 0o600 });

      const port = freePort();
      const server = `ws://127.0.0.1:${port}`;
      serve = new Deno.Command("swamp", {
        args: [
          "serve",
          "--port",
          String(port),
          "--host",
          "127.0.0.1",
          "--auth-mode",
          "token",
          "--admins",
          "user:test-admin",
          "--no-schedule",
        ],
        cwd: repo,
        env: childEnv(Deno.env.toObject()),
        clearEnv: true,
        stdin: "null",
        stdout: "null",
        stderr: "null",
      }).spawn();
      await waitReady(port);

      const viaServe = [
        "--server",
        server,
        "--token-file",
        tokenFile,
        "--json",
      ];
      await swamp(repo, [
        "access",
        "grant",
        "create",
        "--subject",
        "user:alice",
        "--allow",
        "read",
        "--on",
        "workflow:@example/*",
        ...viaServe,
      ]);
      await swamp(repo, [
        "access",
        "grant",
        "create",
        "--subject",
        "user:bob",
        "--allow",
        "run",
        "--on",
        "behavior:portfolio",
        "--methods",
        "record",
        ...viaServe,
      ]);
      await swamp(repo, ["access", "reload", ...viaServe]);

      await Deno.writeTextFile(
        `${repo}/matrix.yaml`,
        `logins: [alice, bob]
actions: [read, run]
resources:
  - workflow:@example/deploy
  - on: behavior:portfolio
    method: record
`,
      );
      io.runSwamp = realSwamp;
      io.repoDir = repo;
      io.env = () => Deno.env.toObject();
      const items = await run({ matrixFile: "matrix.yaml" }, {
        serverUrl: server,
        adminToken: token,
      });

      assertEquals(items.length, 8);
      const decisions = items.map((c) => c.decision);
      assert(decisions.includes("allow"), "some cell is allowed");
      assert(decisions.includes("deny"), "some cell is denied");
      for (const c of items) {
        const direct = await swamp(dir, [
          "access",
          "check",
          "--subject",
          `user:${c.login}`,
          "--action",
          c.action,
          "--on",
          c.resource,
          ...(c.method ? ["--method", c.method] : []),
          ...viaServe,
        ], true);
        const effect = JSON.parse(direct.stdout).effect;
        assertEquals(
          c.decision,
          effect,
          `${c.login} ${c.action} ${c.resource}`,
        );
      }
      assertEquals(
        decisions,
        ["allow", "deny", "deny", "deny", "deny", "deny", "deny", "allow"],
      );
      assertEquals(JSON.stringify(items).includes(token), false);
    } finally {
      Object.assign(io, saved);
      if (serve) {
        serve.kill("SIGTERM");
        await serve.status;
      }
      await Deno.remove(dir, { recursive: true });
    }
  },
});
