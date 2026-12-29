# Check swamp access across subjects and resources

`@puddleworks/access-policy-matrix` checks who can do what on a throwaway swamp
serve. You give it a matrix of test logins, actions and resources, and,
where you know the answer you want, an expected allow or deny. It asks the
serve, through swamp's own `swamp access check`, about every cell, and stores
one dated result with the full matrix and every mismatch.

## What it is for

Before you trust an access policy (the grants on a `swamp serve`), you want to
see it answer the way you meant: alice can read the release workflow, bob can
run `record` on a behavior but not `delete`, nobody else can do either. Doing
that by hand means one `swamp access check` per question and comparing the
answers by eye. This package does all of them in one run and lists the
answers that differ from what you expected.

It is for a **throwaway** test serve: one you started on this computer to try
a policy out, with test logins only. It never creates, changes or revokes a
grant, a group or a token on the serve; it only asks.

## Before you start

- swamp on this computer, signed in to swamp-club (`swamp auth login`), which
  swamp's access checks need.
- A throwaway serve on this computer in token mode, with the grants you want
  to try, and a token for one of its admins. For example, in a scratch swamp
  repo of its own:

  ```bash
  swamp access token mint t-admin --principal user:test-admin --duration 1d
  swamp serve --auth-mode token --admins user:test-admin --host 127.0.0.1 --port 19391
  ```

  `swamp access token mint` keeps the token in that repo's vault and prints
  none of it; `swamp access token reveal t-admin --yes --json` gives it, in
  `.token`. Put it straight into a vault of the repo you run this package in,
  without showing it (`swamp vault put` reads the value from its standard
  input):

  ```bash
  swamp vault create local_encryption test-serve
  swamp access token reveal t-admin --yes --json --repo-dir SCRATCH_REPO \
    | jq -r .token | swamp vault put test-serve admin-token
  ```

## Set it up once

The two settings:

- `serverUrl`: the throwaway serve, as `ws://` or `http://` on this computer
  with its port: `ws://127.0.0.1:19391`, `ws://[::1]:19391` or
  `http://localhost:19391`. Any other host, `wss://`, `https://`, a user, a
  path or a query is refused before anything runs. A serve in a virtual
  machine is checked by running this package inside that machine.
- `adminToken`: the serve's admin token, always read from a vault with
  `vault.get(...)`, never written in the definition. It is used only to ask
  the serve for each decision.

```bash
swamp model create @puddleworks/access-policy-matrix access-policy-matrix-model \
  --global-arg serverUrl=ws://127.0.0.1:19391 \
  --global-arg 'adminToken=${{ vault.get("test-serve", "admin-token") }}'
```

## Write the matrix

A YAML or JSON file in the repo, such as `matrices/release.yaml`:

```yaml
logins: [alice, bob]
actions: [read, run]
resources:
  - workflow:@example/release
  - on: behavior:portfolio
    method: record
expect:
  - {login: alice, action: read, resource: workflow:@example/release, effect: allow}
  - {login: bob, action: run, resource: behavior:portfolio, method: record, effect: allow}
  - {login: alice, action: run, resource: behavior:portfolio, method: record, effect: deny}
```

- `logins`: test login ids, each checked as `user:ID` (`user:alice` is taken
  as `alice`). Up to 50.
- `actions`: any of `run`, `read`, `write`, `approve`, `signal`, `tag` and
  `admin`.
- `resources`: swamp resources, `KIND:PATTERN`, such as
  `workflow:@example/release`; give `on` and a `method` to check a
  method-scoped grant. Up to 50.
- `expect` (optional): the decision you expect for a cell. Each must name a
  cell of the matrix. Cells without one are still checked and stored.

Every login is checked against every action and every resource, up to 1000
cells in one run. The file is refused, before anything runs, if it is outside
the repo, isn't valid, lists something twice, or holds the admin token, an
email address or a home folder path: use made-up test names.

## Run it

```bash
swamp workflow run @puddleworks/access-policy-matrix --input matrixFile=matrices/release.yaml
```

Then read the result:

```bash
swamp data query 'behavior("access-policy-matrix-model") && name == "result"' \
  --select content --json | jq '.results[0] | {verdict, summary, mismatches}'
```

## What you get

One dated result per run, kept as a new version of the `result` data:

- `items`: every cell, with its `login`, `action`, `resource` and `method`;
  the `decision` swamp returned (`allow` or `deny`) and how many grants
  matched; its `expected` decision, if you gave one, and its `outcome`
  (`match`, `mismatch`, `not-checked` or `no-expectation`). A check that
  failed is `error`, with a fixed reason.
- `mismatches`: each cell whose decision differs from its expectation, with
  its login, action, resource, method, expected and actual decision.
- `counts`, a one-line `summary`, and a `verdict`: `as-expected`,
  `mismatches-found`, or `checks-failed` when any cell could not be checked.

When a check shows that every later one would fail too (swamp is not signed
in, the serve refused the admin token, the serve could not be reached or did
not answer within 10 seconds), the run stops there, and the cells left are
stored as `not-checked`.

## What it never does

- It never creates, changes or revokes a grant, group or token. The only
  command it runs is `swamp access check`, once per cell.
- It never shows or stores the admin token. The token goes to swamp in a file
  only its owner can read, in a temporary folder that is removed when the run
  ends, however it ends. Anything that might hold it is cleaned before it is
  stored or logged.
- It never keeps swamp's own messages, which can name the serve: only the
  decisions and fixed reasons. The result names no serve host and holds no
  token, email address or home folder path.
- It never asks any serve that isn't on this computer, and it calls no model.
- It doesn't judge whether a policy is right: it reports the decisions and
  where they differ from what you expected.

swamp runs with the path, home folder and temporary folder, swamp's own
swamp-club sign-in settings when they are set (`SWAMP_CONFIG_DIR`,
`SWAMP_HOME`, `XDG_CONFIG_HOME`, `SWAMP_API_KEY`, `SWAMP_API_KEY_FILE`,
`SWAMP_SIGNIN_TOKEN`, `SWAMP_CLUB_URL`) and telemetry off; any other setting,
such as a serve token or serve address in your environment, is not passed on.

Why it works this way: the decision records in `docs/adr/`, in the
repository (they are not in the package).

## For the builder

Built by puddleworks-factory from the app spec `access-policy-matrix`; see
`CLAUDE.md` for the bounded purpose and what is out of scope. Spec: version 1,
hash `447368842fa16db8d9c02e5770ba3579645a85194342b3a5acf06fb53e01b6fe`.

- Extension: `@puddleworks/access-policy-matrix` in
  `extensions/models/access_policy_matrix.ts`, its logic in
  `extensions/models/_lib/`
- Entry point: workflow `@puddleworks/access-policy-matrix` in
  `workflows/workflow-access-policy-matrix.yaml`
- Delivery method: `packaged_script`

Test it:

```bash
DENO=$(swamp doctor extensions --json | jq -r '.denoPath')
$DENO check extensions/models/access_policy_matrix.ts
$DENO test --allow-read --allow-write --allow-run --allow-env --allow-net extensions/models/
```

One test starts a throwaway serve of its own, on a free port on this
computer, from a scratch folder it removes afterwards. It needs swamp on the
PATH, signed in to swamp-club, and is skipped when swamp isn't there or `CI`
is set.

CI (`.github/workflows/ci.yml`) runs the tests and a publish dry run. The dry
run needs two repository secrets, `SWAMP_API_KEY` and `SWAMP_SIGNIN_TOKEN`:
`swamp auth token create` prints both.
