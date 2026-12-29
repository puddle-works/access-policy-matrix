# 0003. The admin token stays in one file, and swamp gets a small environment

## Status

Accepted, 2026-12-29.

## Context

No token may be printed or stored. A command's arguments can be seen by other
programs on the computer, an environment variable is passed to every child,
and swamp's messages, logs and the stored result could all carry text the
package didn't write. swamp also needs its own swamp-club sign-in to run an
access check, which may come from the home folder or from environment
variables.

## Decision

- The token is written only to `token` in a new temporary folder (folder 0700,
  file 0600) and given to swamp as `--token-file`. The folder is removed when
  the run ends, however it ends.
- A matrix file, or a `matrixFile` path, that holds the token or its secret
  (the part after its first dot) is refused before any check, so it can't
  reach swamp's arguments. The file is searched both as written and as read,
  so a YAML escape doesn't hide the token.
- Every string stored, logged or thrown is cleaned of the token and its
  secret, each when 8 characters or more.
- swamp runs in that temporary folder with a cleared environment: `PATH`,
  `HOME`, `TMPDIR`, swamp's sign-in variables when set (`SWAMP_CONFIG_DIR`,
  `SWAMP_HOME`, `XDG_CONFIG_HOME`, `SWAMP_API_KEY`, `SWAMP_API_KEY_FILE`,
  `SWAMP_SIGNIN_TOKEN`, `SWAMP_CLUB_URL`) and `SWAMP_NO_TELEMETRY=1`.

## Consequences

- A serve token or serve address in the caller's environment
  (`SWAMP_SERVER_TOKEN`, `SWAMP_SERVE_URL` and the rest) can't change which
  serve is asked or with which token.
- swamp keeps its own sign-in wherever it comes from, and its telemetry is off
  for every check.
- A run stopped by the computer itself (power lost) could leave the temporary
  folder behind, as any temporary file can be.
