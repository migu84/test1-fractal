# Data processing platform on Azure

A governed data processing platform (Databricks + ADLS Gen2). The whole sample
is one file, [`infra.ts`](infra.ts): the blueprint (structure, guardrails,
operations) and the Azure deployment (one offer per component),
default-exported.

## What it provisions

```
DistributedDataProcessing (analytics-workspace)  Azure Databricks workspace (premium)
  ├─ ComputeCluster (analytics-cluster)          Databricks cluster
  ├─ DataProcessingJob (etl-job)                 Scheduled ETL job (needs the cluster)
  └─ MlExperiment (fraud-model)                  MLflow experiment tracker
Datalake (acmebigdatalake)                       ADLS Gen2 storage account
```

The ETL job links to the data lake with `purpose: 'curated'`; the agent hands
the job the lake URI at run time as `LAKE_CURATED_URI`.

Guardrails (max workers, auto-termination, retries) are locked in the
blueprint. The application decides only names and the schedule, through the
operations. The Azure offer mapping is the `select` map at the end of
`infra.ts`.

| Setting | Value | Where |
|---|---|---|
| Organization | `e23fb672-…` | `owner` in `infra.ts` |
| Bounded context | `data-platform` | `boundedContextId` |
| Live System | `data-processing-platform` | `toLiveSystem({name})` |
| Environment | `testenvironment1` | `toLiveSystem({environment})` |
| Azure region | `westeurope` | `region` |

## Prerequisites

1. The repository setup in the [root README](../../README.md).
2. A Fractal Cloud **environment** `testenvironment1`, owned by the
   organization above and connected to an Azure subscription. This sample
   deploys a Live System into an environment; it does not create the
   environment.
3. That environment's Azure agent on **v8.49.0 or later**, the version SDK
   3.2.1 declares for these offers (run *Update agent* on the environment
   first). The agent creates the Live System's resource
   group in its own region; this sample cannot set it. `region` in `infra.ts`
   (`westeurope`) pins every component to the same region, so keep the two
   equal.

## Things to know

- `acmebigdatalake` becomes an Azure storage account name, which is global
  across Azure, lowercase alphanumeric, 24 characters max. If it is taken,
  change the component id and its key in `select`.
- The ETL job runs a pinned public sample wheel (`ETL_JOB_WHEEL` in
  `infra.ts`) until you replace it with your own. Its schedule is a Quartz cron
  expression (seconds first, UTC): `0 0 9 ? * MON-FRI` is 09:00 UTC on
  weekdays. Databricks rejects the 5-field Unix form.
- A Live System's id is its bounded context and name, not its environment:
  the runner refuses to deploy this one to a second environment. Deploying the
  sample elsewhere needs a new Live System name and a new data lake id.

## Run

From the repository root, with the credentials loaded (see the root README):

```bash
npx --no-install fractal-sdk validate samples/data-processing-platform/infra.ts --offline
npx --no-install fractal-sdk plan     samples/data-processing-platform/infra.ts
npx --no-install fractal-sdk deploy   samples/data-processing-platform/infra.ts --timeout 60
npx --no-install fractal-sdk destroy  samples/data-processing-platform/infra.ts --yes
```
