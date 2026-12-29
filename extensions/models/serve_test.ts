/**
 * Tests for the serve address, the environment swamp gets, the check's
 * arguments and how swamp's replies are read.
 *
 * @module
 */
import { assertEquals, assertThrows } from "jsr:@std/assert@1.0.19";
import {
  checkArgs,
  checkServerUrl,
  childEnv,
  classify,
  type Kind,
  REASONS,
  ServeError,
  STOPS,
} from "./_lib/serve.ts";
import { decisionReply, REPLIES } from "./testdata/fixture_serve.ts";

Deno.test("only a ws or http serve on this computer is accepted", () => {
  for (
    const ok of [
      "ws://127.0.0.1:19391",
      "http://localhost:9090",
      "ws://[::1]:9090",
      "ws://127.0.0.1:19391/",
      "WS://LOCALHOST:9090",
    ]
  ) {
    checkServerUrl(ok);
  }
});

Deno.test("any other serve is refused without echoing its address", () => {
  for (
    const bad of [
      "ws://192.0.2.1:9090",
      "ws://example.com:9090",
      "ws://127.0.0.2:9090",
      "ws://localhost.example:9090",
      "ws://tester@127.0.0.1:9090",
      "ws://127.0.0.1:9090/path",
      "ws://127.0.0.1:9090/?q=1",
      "ws://127.0.0.1:9090/#f",
      "ws://127.0.0.1",
      "wss://127.0.0.1:9090",
      "https://localhost:9090",
      "ftp://127.0.0.1:9090",
      "127.0.0.1:9090",
      "not a url",
      "",
    ]
  ) {
    const e = assertThrows(
      () => checkServerUrl(bad),
      ServeError,
      undefined,
      bad,
    );
    // The message gives ws://127.0.0.1:PORT as its example, so that one is in it.
    if (bad.length > 3 && bad !== "ws://127.0.0.1") {
      assertEquals(e.message.includes(bad), false, bad);
    }
  }
});

Deno.test("swamp gets only the path, home, temp folder and its own sign-in", () => {
  const parent = {
    PATH: "/bin",
    HOME: "/h",
    TMPDIR: "/t",
    SWAMP_CONFIG_DIR: "/c",
    SWAMP_HOME: "/sh",
    XDG_CONFIG_HOME: "/x",
    SWAMP_API_KEY: "k",
    SWAMP_API_KEY_FILE: "/kf",
    SWAMP_SIGNIN_TOKEN: "s",
    SWAMP_CLUB_URL: "https://club.example",
    SWAMP_SERVER_TOKEN: "leak",
    SWAMP_SERVER_TOKEN_FILE: "/leak",
    SWAMP_SERVE_URL: "ws://192.0.2.1:1",
    SWAMP_SERVER_URL: "ws://192.0.2.1:1",
    SWAMP_REPO_DIR: "/r",
    AWS_SECRET_ACCESS_KEY: "leak",
    SWAMP_NO_TELEMETRY: "0",
  };
  assertEquals(childEnv(parent), {
    PATH: "/bin",
    HOME: "/h",
    TMPDIR: "/t",
    SWAMP_CONFIG_DIR: "/c",
    SWAMP_HOME: "/sh",
    XDG_CONFIG_HOME: "/x",
    SWAMP_API_KEY: "k",
    SWAMP_API_KEY_FILE: "/kf",
    SWAMP_SIGNIN_TOKEN: "s",
    SWAMP_CLUB_URL: "https://club.example",
    SWAMP_NO_TELEMETRY: "1",
  });
  assertEquals(childEnv({ PATH: "/bin" }), {
    PATH: "/bin",
    SWAMP_NO_TELEMETRY: "1",
  });
});

Deno.test("a check's arguments are exactly swamp access check's", () => {
  const cell = {
    login: "alice",
    action: "read" as const,
    resource: "workflow:@example/deploy",
    method: null,
  };
  assertEquals(checkArgs(cell, "ws://127.0.0.1:1", "/t/token"), [
    "access",
    "check",
    "--subject",
    "user:alice",
    "--action",
    "read",
    "--on",
    "workflow:@example/deploy",
    "--server",
    "ws://127.0.0.1:1",
    "--token-file",
    "/t/token",
    "--json",
  ]);
  assertEquals(
    checkArgs({ ...cell, method: "record" }, "ws://127.0.0.1:1", "/t/token")
      .slice(0, 10),
    [
      "access",
      "check",
      "--subject",
      "user:alice",
      "--action",
      "read",
      "--on",
      "workflow:@example/deploy",
      "--method",
      "record",
    ],
  );
});

const ARGS = [
  "access",
  "check",
  "--subject",
  "user:alice",
  "--action",
  "read",
  "--on",
  "workflow:x",
];

Deno.test("allow and deny are read with the grants that matched", () => {
  assertEquals(classify(decisionReply(ARGS, "allow", 2)), {
    decision: "allow",
    matchingGrants: 2,
  });
  assertEquals(classify(decisionReply(ARGS, "deny", 0)), {
    decision: "deny",
    matchingGrants: 0,
  });
  assertEquals(classify(decisionReply(ARGS, "deny", 1)), {
    decision: "deny",
    matchingGrants: 1,
  });
  const deny0 = decisionReply(ARGS, "deny", 0);
  assertEquals(classify({ ...deny0, code: 0 }).decision, "deny");
});

Deno.test("an allow that did not exit 0, and output that isn't an answer, are failures", () => {
  const allow = decisionReply(ARGS, "allow", 1);
  assertEquals(classify({ ...allow, code: 1 }), {
    decision: "error",
    kind: "failed",
  });
  assertEquals(classify({ code: 0, stdout: "not json", stderr: "" }), {
    decision: "error",
    kind: "failed",
  });
  assertEquals(
    classify({ code: 0, stdout: '{"effect":"maybe"}', stderr: "" }),
    {
      decision: "error",
      kind: "failed",
    },
  );
});

Deno.test("each way a check fails gets its fixed kind", () => {
  const kinds: Array<[keyof typeof REPLIES, Kind]> = [
    ["invalidAction", "invalid-action"],
    ["invalidResource", "invalid-resource"],
    ["otherCheckFailure", "failed"],
    ["notAdmin", "unauthorized"],
    ["unknownToken", "unauthorized"],
    ["unreachable", "unreachable"],
    ["notSignedIn", "not-signed-in"],
    ["timeout", "timeout"],
  ];
  for (const [reply, kind] of kinds) {
    assertEquals(
      classify(REPLIES[reply]()),
      { decision: "error", kind },
      reply,
    );
  }
  assertEquals(classify({ code: -1, stdout: "", stderr: "", notFound: true }), {
    decision: "error",
    kind: "no-swamp",
  });
});

Deno.test("the kinds that make every later check fail stop the run", () => {
  assertEquals(
    [...STOPS].sort(),
    ["no-swamp", "not-signed-in", "timeout", "unauthorized", "unreachable"],
  );
  for (const r of Object.values(REASONS)) assertEquals(r.length > 0, true);
});
