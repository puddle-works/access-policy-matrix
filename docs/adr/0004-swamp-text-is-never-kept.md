# 0004. swamp's own text is never kept, and some errors stop the run

## Status

Accepted, 2026-12-29.

## Context

The stored result must hold no host name, email, home folder path, account
name or secret. swamp's answers and error messages can hold the serve's
address, sign-in hints and anything else. Some failures mean every later check
would fail too: up to 1000 cells of the same error helps nobody, and a serve
that hangs would take 10 seconds a cell.

## Decision

- From swamp's answer only `effect` and the number of matching grants are
  kept. A failure is read from swamp's `code` and the start of its error text
  only to give it a kind, stored with a fixed reason: `not-signed-in`,
  `unauthorized`, `unreachable`, `timeout`, `no-swamp`, `invalid-action`,
  `invalid-resource` or `failed`.
- `not-signed-in`, `unauthorized`, `unreachable`, `timeout` and `no-swamp`
  stop the run: that cell is an error, and every later cell is stored as
  `not-checked`. The other kinds stay with their cell, and the run goes on.
- Logins, resources, methods and the matrix path are held to fixed patterns;
  text that looks like an email address or a home folder is refused, and a
  refusal names the field and its position, never the value.

## Consequences

- The result says what kind of failure happened, not swamp's exact words; to
  see those, run the same `swamp access check` by hand.
- The verdict is `checks-failed` whenever any cell is an error or not checked.
