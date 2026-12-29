# 0001. Check each cell with swamp access check and the serve's admin token

## Status

Accepted, 2026-12-29.

## Context

The request is to run swamp's own access checks for every cell of a matrix of
test logins, actions and resources on a throwaway serve. By hand this was done
two ways: minting a one-day token per test login and asking
`swamp access can-i` as that login, or asking `swamp access check --subject`
for each login. Tried on a throwaway serve, `swamp access check --server`
answers for any login from the serve's grants, with the grants that matched,
in about a quarter of a second, but only with an admin's token. For test
logins, which carry no groups or collectives, `can-i` with each login's own
token gave the same answers.

## Decision

Each cell is one `swamp access check --subject user:LOGIN --action ACTION
--on RESOURCE [--method METHOD] --server URL --token-file FILE --json`, with
the serve's admin token, which the builder keeps in a vault. No test token is
minted and no grant is made: the package only asks. The owner chose this over
minting tokens for `can-i` (with both answers compared) and over the package
starting a serve of its own.

## Consequences

- The package runs one swamp command and changes nothing on the serve, so the
  rules on test tokens (one day at most, never shown or stored) hold with the
  admin token as the only token.
- It needs an admin token of the serve, and swamp signed in to swamp-club.
- It answers what the serve's policy says for each login; it does not test a
  login's own sign-in path, which `can-i` would.
