/**
 * The README explains what the package is for and how to use it, and its
 * example matrix is a valid one; the ADRs have the four parts the spec asks
 * for.
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { parseMatrix } from "./_lib/matrix.ts";

const README = Deno.readTextFileSync(
  new URL("../../README.md", import.meta.url),
);

Deno.test("the README says what it is for and what it never does", () => {
  for (
    const text of [
      "## What it is for",
      "throwaway",
      "never creates, changes or revokes",
      "## What it never does",
    ]
  ) {
    assertEquals(README.includes(text), true, text);
  }
});

Deno.test("the README's example matrix is a valid matrix with expectations", () => {
  const block = README.match(/```yaml\n(logins:[\s\S]*?)```/);
  assertEquals(block !== null, true, "a yaml block starting with logins:");
  const m = parseMatrix(block![1]);
  assertEquals(m.cells.length >= 4, true);
  assertEquals(m.expected.size >= 1, true);
});

Deno.test("the README names both settings, the vault and the loopback rule", () => {
  for (
    const text of [
      "`serverUrl`",
      "`adminToken`",
      "vault.get(",
      "127.0.0.1",
      "swamp access token reveal",
      "signed in to swamp-club",
    ]
  ) {
    assertEquals(README.includes(text), true, text);
  }
});

Deno.test("every ADR has a status, context, decision and consequences", async () => {
  const dir = new URL("../../docs/adr/", import.meta.url);
  const names: string[] = [];
  for await (const e of Deno.readDir(dir)) {
    if (e.isFile && e.name.endsWith(".md")) names.push(e.name);
  }
  assertEquals(names.length >= 4, true);
  for (const name of names) {
    assertEquals(/^\d{4}-[a-z0-9-]+\.md$/.test(name), true, name);
    const text = await Deno.readTextFile(new URL(name, dir));
    for (const part of ["Status", "Context", "Decision", "Consequences"]) {
      assertEquals(
        new RegExp(`^## ${part}$`, "m").test(text),
        true,
        `${name}: ${part}`,
      );
    }
  }
});
