# 0002. Only a serve on this computer counts as throwaway

## Status

Accepted, 2026-12-29.

## Context

The package must run only against a throwaway test serve it is pointed at, and
never against a live one. Whether a serve is throwaway can't be seen from
outside it.

## Decision

`serverUrl` must be `ws://` or `http://`, with the host `127.0.0.1`, `[::1]`
or `localhost`, a port, and no user, password, path, query or fragment.
Anything else is refused before the matrix is read or swamp runs, and the
message doesn't repeat the address.

## Consequences

- A live serve on another machine can't be asked by mistake.
- A serve in a virtual machine is checked by running the package inside that
  machine.
- A live serve on this computer would still be accepted: the builder points
  the package only at a serve they started for testing, as the README says.
- `wss://` and `https://` are refused, which a serve on this computer doesn't
  need.
