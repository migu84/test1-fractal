# Fractal Cloud samples

Ready-to-run Fractals and Live Systems, authored and deployed with the
[Fractal Cloud TypeScript SDK](https://www.npmjs.com/package/@fractal_cloud/sdk).
Each sample is one folder under `samples/` holding a single `infra.ts`: the
blueprint and the deployment of one Live System.

| Sample | Cloud | What it deploys |
|---|---|---|
| [`data-processing-platform`](samples/data-processing-platform/README.md) | Azure | Databricks workspace, cluster, scheduled ETL job, MLflow experiment, ADLS Gen2 data lake |
| [`aks-wiz-compliant`](samples/aks-wiz-compliant/README.md) | Azure | AKS cluster (Standard tier, locked node pool, Entra ID with Azure RBAC) onboarded to Wiz: connector, admission controller (audit only), runtime sensor. **Does not work on AKS yet**: a deploy creates a billed cluster and then fails on the Wiz component. Needs a caas-k8s agent release with the fix, see its README |

## Layout

```
samples/
  <sample>/
    infra.ts       The blueprint and its deployment, default-exported. The only
                   file of a sample you edit.
    README.md      What the sample provisions, its prerequisites, how to run it
package.json       Pins @fractal_cloud/sdk (and TypeScript, for the type check) to one
                   exact version for every sample; no code
package-lock.json  Locks the whole dependency tree
tsconfig.typecheck.json  Type check only (`npm run typecheck`); nothing is compiled.
                   (tsconfig.json is the editor's, written by `npx fractal-sdk init`,
                   and not committed.)
.sample.env        Template for the service account credentials
.github/workflows/
  ci.yml           Locked install, type check and offline validation of every sample,
                   npm audit
  deploy.yml       Manual deploy of a chosen sample to a chosen environment
```

Nothing is compiled: Node.js 22.18+ runs each `infra.ts` as is. A `build/` or
`dist/` folder is a leftover and is git-ignored.

## Setup

1. Node.js 22.18 or later.
2. A Fractal Cloud service account (client id + secret).
3. The locked install, the same one CI and the deploy workflow use:

   ```bash
   npm ci --ignore-scripts
   cp .sample.env .env && chmod 600 .env       # fill in the two values
   set -a && . ./.env && set +a
   ```

| Variable | Required | Description |
|---|---|---|
| `FRACTAL_CLIENT_ID` | yes (not for `validate --offline`) | Service account id |
| `FRACTAL_CLIENT_SECRET` | yes (not for `validate --offline`) | Service account secret |

Then run a sample from the repository root:

```bash
npx --no-install fractal-sdk validate samples/<sample>/infra.ts --offline   # no account needed
npx --no-install fractal-sdk plan     samples/<sample>/infra.ts             # read-only
npx --no-install fractal-sdk deploy   samples/<sample>/infra.ts --timeout 60
npx --no-install fractal-sdk destroy  samples/<sample>/infra.ts --yes
```

`deploy` registers the blueprint, validates on the control plane (a blocking
issue stops it before anything is submitted), submits the Live System and
prints each component's status until all are Active. It exits 1 on a failed
component, with its reason, or on timeout. `--no-wait` returns once submitted.
`destroy` deletes the Live System; the blueprint stays registered.

Each sample names its organization, bounded context, Live System and
environment in its `infra.ts`. `--env` overrides the environment of a **new**
Live System only: a Live System's id does not include its environment, so the
runner refuses to deploy an existing one to another. The runner also reads
`FRACTAL_ENVIRONMENT` as the default for `--env`: if your shell exports it, a
new Live System goes to that environment instead of the one the file names.
Run `unset FRACTAL_ENVIRONMENT` unless you mean it.

For editor autocomplete, run `npx --no-install fractal-sdk init`. It writes a
`tsconfig.json` for the editor only (git-ignored); the runner does not read it.

To move to a newer SDK, change the exact version in `package.json`, run
`npm install --ignore-scripts`, validate every sample, and commit both files.

## Adding a sample

1. Create `samples/<name>/infra.ts`, default-exporting
   `defineDeployment({fractal, liveSystem})` from
   `@fractal_cloud/sdk/deployment`. Start from an existing sample.
2. Give it its own Fractal id, bounded context and Live System name: two
   samples sharing a Live System name in one bounded context would overwrite
   each other. Import local files with their extension (`./network.ts`); Node
   strips types only, so no `enum`, `namespace` or parameter properties.
3. Add `samples/<name>/README.md` and a row in the table above.
4. Add `<name>` to the `sample` options in `.github/workflows/deploy.yml`, and
   its environment to the `environment` options if it is a new one.
5. `npm run typecheck` and
   `npx --no-install fractal-sdk validate samples/<name>/infra.ts --offline`.
   CI type-checks and validates every `samples/*/infra.ts` on its own.

## GitHub Actions

`ci.yml` runs on pull requests and pushes to `main`: a locked install
(`npm ci --ignore-scripts`), a type check of every sample (`npm run typecheck`:
a type error or an unused import fails it), offline validation of every sample
and `npm audit --audit-level=high`. It uses no credentials.

`deploy.yml` is manual (**Actions → Deploy a sample → Run workflow**). Pick the
sample, the environment and the mode. Deploys of one sample to one environment
are serialized. It installs from the lockfile before any secret is in the
environment; only the deploy step receives the credentials. The selected
environment name is passed as `--env`, so each choice targets the Fractal
environment of the same name.

| Kind | Name | Value |
|---|---|---|
| Variable | `SERVICE_ACCOUNT_ID` | Service account id |
| Secret | `SERVICE_ACCOUNT_SECRET` | Service account secret |

Set both on the repository (**Settings → Secrets and variables → Actions**).
The deploy step passes them to the runner as `FRACTAL_CLIENT_ID` and
`FRACTAL_CLIENT_SECRET`. No GitHub environment is needed or used.

### Moving from the `src/` version

The deploy workflow reads the same names as before: the *variable*
`SERVICE_ACCOUNT_ID` and the secret `SERVICE_ACCOUNT_SECRET`; keep both. Remove
the old `OWNER_ID` and `BC_NAME` once nothing else uses them, and rename the two
variables in your local `.env` to `FRACTAL_CLIENT_ID` and
`FRACTAL_CLIENT_SECRET`.
