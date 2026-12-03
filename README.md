# Data processing platform on Azure

A governed data processing platform, authored and deployed with the
[Fractal Cloud TypeScript SDK](https://www.npmjs.com/package/@fractal_cloud/sdk).
The whole project is one file, `infra.ts`.

## Before the first deploy (moving from the `src/` version)

The deploy workflow reads **new secret names**. Until they exist, deploys fail
on missing credentials.

1. **Create the secrets** `FRACTAL_CLIENT_ID` (the service account id) and
   `FRACTAL_CLIENT_SECRET` (its secret). Both are **secrets** now. Before, the
   id was the *variable* `SERVICE_ACCOUNT_ID` and the secret was
   `SERVICE_ACCOUNT_SECRET`.
2. **Remove** the old `SERVICE_ACCOUNT_ID`, `SERVICE_ACCOUNT_SECRET`, `OWNER_ID`
   and `BC_NAME` once nothing else uses them: nothing here reads them any more.
   The organization and bounded context are set in `infra.ts`.
3. **Create the GitHub environment** for each environment you deploy to
   (**Settings → Environments**, e.g. `testenvironment1`). Put the two secrets
   on it, or on the repository, and add protection rules if you want them
   (required reviewers for `prod`). GitHub creates a missing environment on
   first use with no secrets and no protection, and that run fails.
4. Locally, rename the two variables in your `.env` (see `.sample.env`).

## What it provisions

```
DistributedDataProcessing (analytics-workspace)  Azure Databricks workspace (premium)
  ├─ ComputeCluster (analytics-cluster)          Databricks cluster
  ├─ DataProcessingJob (etl-job)                 Scheduled ETL job (needs the cluster)
  └─ MlExperiment (fraud-model)                  MLflow experiment tracker
Datalake (acmebigdatalake)                       ADLS Gen2 storage account
```

## Layout

```
infra.ts           The blueprint (structure, guardrails, operations) and the
                   Azure deployment (one offer per component), default-exported.
                   The only file you edit.
package.json       Pins @fractal_cloud/sdk to one exact version; no code
package-lock.json  Locks the SDK's whole dependency tree
.github/workflows/
  ci.yml           Locked install, offline validation, npm audit
  deploy.yml       Manual deploy to a chosen environment
```

Guardrails (max workers, auto-termination, retries) are locked in the
blueprint. The application decides only names and the schedule, through the
operations. The Azure offer mapping is the `select` map at the end of
`infra.ts`.

`acmebigdatalake` becomes an Azure storage account name, which is global across
Azure, lowercase alphanumeric, 24 characters max. Change it in both places in
`infra.ts` if it is taken.

## Prerequisites

1. Node.js 22.18 or later.
2. A Fractal Cloud service account (client id + secret).
3. A Fractal Cloud **environment** (`testenvironment1` by default), owned by
   the organization set in `infra.ts` and already connected to an Azure
   subscription. This repo deploys a Live System into an environment; it does
   not create the environment.
4. That environment's Azure agent on **v8.47.0 or later** (run *Update agent*
   on the environment first). The agent creates the Live System's resource
   group in its own region; this repo cannot set it. `region` in `infra.ts`
   (`westeurope`) pins every component to the same region, so keep the two
   equal.

The ETL job runs a pinned public sample wheel (`ETL_JOB_WHEEL` in `infra.ts`)
until you replace it with your own. Its schedule is a Quartz cron expression
(seconds first, UTC): `0 0 9 ? * MON-FRI` is 09:00 UTC on weekdays.

## Run locally

The locked path, the same one CI and the deploy workflow use: the SDK and every
package below it come from `package-lock.json`.

```bash
npm ci --ignore-scripts
npx --no-install fractal-sdk validate infra.ts --offline     # no account needed

cp .sample.env .env && chmod 600 .env                         # fill in the two values
set -a && . ./.env && set +a

npx --no-install fractal-sdk plan    infra.ts --env testenvironment1   # read-only
npx --no-install fractal-sdk deploy  infra.ts --env testenvironment1 --timeout 60
npx --no-install fractal-sdk destroy infra.ts --env testenvironment1 --yes
```

For a quick try without installing, `npx -y @fractal_cloud/sdk@3.1.0 <command>`
runs the same SDK version, but resolves its dependencies fresh on each run
instead of from the lockfile. Prefer the locked path whenever credentials are
in the environment.

`deploy` registers the blueprint, validates on the control plane (a blocking
issue stops it before anything is submitted), submits the Live System and
prints each component's status until all are Active. It exits 1 on a failed
component, with its reason, or on timeout. `--no-wait` returns once submitted.
`destroy` deletes the Live System; the blueprint stays registered.

| Variable | Required | Description |
|---|---|---|
| `FRACTAL_CLIENT_ID` | yes (not for `validate --offline`) | Service account id |
| `FRACTAL_CLIENT_SECRET` | yes (not for `validate --offline`) | Service account secret |

The environment is the `--env` flag. The organization, bounded context
(`data-platform`), Live System name and Azure region are set in `infra.ts`.

For editor autocomplete, run `npx --no-install fractal-sdk init`. It writes a
`tsconfig.json` for the editor only (git-ignored); the runner does not read it.

To move to a newer SDK, change the exact version in `package.json`, run
`npm install --ignore-scripts`, and commit both files.

## GitHub Actions

`ci.yml` runs on pull requests and pushes to `main`: a locked install
(`npm ci --ignore-scripts`), offline validation and `npm audit --audit-level=high`.
It uses no credentials.

`deploy.yml` is manual (**Actions → Deploy data processing platform → Run
workflow**). Pick the environment and the mode. Deploys to the same environment
are serialized. It installs from the lockfile before any secret is in the
environment; only the deploy step receives the credentials.

| Kind | Name | Value |
|---|---|---|
| Secret | `FRACTAL_CLIENT_ID` | Service account id |
| Secret | `FRACTAL_CLIENT_SECRET` | Service account secret |

Set them on the repository or on each GitHub environment (see
[Before the first deploy](#before-the-first-deploy-moving-from-the-src-version)).
The selected environment name is passed as `--env`, so each choice targets the
Fractal environment of the same name.
