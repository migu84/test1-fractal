// The governed data processing platform on Azure, in one file.
//
// From the repository root:
//
//   npm ci --ignore-scripts                                       # SDK, as locked
//   npx --no-install fractal-sdk validate samples/data-processing-platform/infra.ts --offline
//   npx --no-install fractal-sdk plan     samples/data-processing-platform/infra.ts
//   npx --no-install fractal-sdk deploy   samples/data-processing-platform/infra.ts
//
// Node.js 22.18+ runs this file as is, with no compile step. The root
// package.json only pins the SDK version and package-lock.json its
// dependencies. Credentials come from FRACTAL_CLIENT_ID and
// FRACTAL_CLIENT_SECRET in the environment.
//
// The Live System deploys to the environment named below (testenvironment1).
// Its id is its bounded context and name, not its environment, so the runner
// refuses to deploy it to a second one; and the data lake id is a global
// Azure storage account name. Deploying this sample elsewhere means a new
// Live System name and a new lake id, not only a different --env.
//
// Before the first deploy, the environment's Azure agent must be on v8.49.0 or
// later, the version SDK 3.2.1 declares for these offers (run Update agent on
// the environment). The agent creates the Live
// System's resource group in its own region; `region` below pins every
// component to the same one, so keep the two equal.
import {
  AzureDatabricks,
  AzureDatabricksCluster,
  AzureDatabricksJob,
  AzureDatabricksMlflow,
  AzureDatalake,
  ComputeCluster,
  DataProcessingJob,
  Datalake,
  DistributedDataProcessing,
  MlExperiment,
  createFractal,
  type DatalakeLink,
} from '@fractal_cloud/sdk';
import {defineDeployment} from '@fractal_cloud/sdk/deployment';

// The organization that owns the bounded context and the environment.
const owner = {
  ownerType: 'Organizational',
  ownerId: 'e23fb672-f8f3-4780-ae8b-134a6f58db33',
};

// The Azure region of every component: the region of the environment's agent.
const region = 'westeurope';

// What the ETL job runs. Databricks refuses a job that names no artifact. This
// is the public sample wheel (fractal-workload-samples jobs/databricks/
// python-wheel), pinned by digest: `fractal_sample_job.main()` counts 1000
// generated rows with Spark. Replace it with the real ETL wheel.
const ETL_JOB_WHEEL = {
  artifactType: 'python_wheel',
  artifactUri:
    'https://europe-docker.pkg.dev/v2/yanchware/fractal-cloud-public-components/yanchware/fractal-sample-databricks-job-python/blobs/sha256:046252852537a8c1d0ffdd2f2a089fec480bfc8c66019372e7193e1eca8b46a1',
  packageName: 'fractal_sample_job',
  entryPoint: 'main',
} as const;

// The blueprint: vendor-neutral components, their guardrails and links. The
// guardrails (max workers, auto-termination, retries) are locked here; the app
// decides only names and the schedule, through the operations.
const fractal = createFractal({
  id: 'data-processing-platform',
  version: {major: 1, minor: 0, patch: 0},
  description:
    'Governed data platform: a Spark workspace hosting a cluster, a ' +
    'scheduled ETL job, an ML experiment tracker, and a versioned data lake.',
  boundedContextId: {...owner, name: 'data-platform'},
  blueprint: bp => {
    // The workspace the cluster, job and experiment live in; each declares
    // dependsOn(workspace), which places it there and orders provisioning.
    // The data lake is a standalone storage account and needs no workspace.
    const workspace = bp.add(
      DistributedDataProcessing({
        id: 'analytics-workspace',
        displayName: 'Analytics Workspace',
      }),
    );
    const cluster = bp.add(
      ComputeCluster({
        id: 'analytics-cluster',
        displayName: 'Analytics Cluster',
      })
        .withMaxWorkers(10)
        .withAutoTerminationMinutes(30)
        .dependsOn(workspace),
    );
    const job = bp.add(
      DataProcessingJob({id: 'etl-job', displayName: 'ETL Job'})
        .withMaxRetries(3)
        .dependsOn(cluster)
        .dependsOn(workspace),
    );
    const experiment = bp.add(
      MlExperiment({
        id: 'fraud-model',
        displayName: 'Fraud Detection Model',
      }).dependsOn(workspace),
    );
    // Becomes an ADLS Gen2 storage account name: global across Azure,
    // lowercase alphanumeric, 24 characters at most. 'lake' is taken.
    const lake = bp.add(
      Datalake({id: 'acmebigdatalake', displayName: 'Data Lake'}),
    );
    // The job writes its output to the lake; the agent hands the job the lake
    // URI at run time (LAKE_CURATED_URI).
    bp.link(job, lake, {purpose: 'curated'} satisfies DatalakeLink);
    return {workspace, cluster, job, experiment, lake};
  },
  operations: s => ({
    /** The name the application gives its compute cluster. */
    withClusterName: (v: string) => s.cluster.set('clusterName', v),
    /** The ETL job's schedule: Quartz cron, seconds first, UTC. */
    withJobSchedule: (v: string) => s.job.set('cronSchedule', v),
    /** The display name the application gives its ML experiment. */
    withExperimentName: (v: string) => s.experiment.set('experimentName', v),
  }),
});

// The deployment: one Azure offer per component, and the environment to deploy
// to (`--env` overrides its name).
export default defineDeployment({
  fractal,
  liveSystem: fractal
    .specialize()
    .withClusterName('analytics2')
    // 09:00 UTC, Monday to Friday. Databricks rejects the 5-field Unix form.
    .withJobSchedule('0 0 9 ? * MON-FRI')
    .withExperimentName('fraud')
    .toLiveSystem({
      name: 'data-processing-platform',
      environment: {...owner, name: 'testenvironment1'},
      select: {
        'analytics-workspace': AzureDatabricks({
          pricingTier: 'premium',
          region,
        }),
        'analytics-cluster': AzureDatabricksCluster({region}),
        'etl-job': AzureDatabricksJob({...ETL_JOB_WHEEL, region}),
        'fraud-model': AzureDatabricksMlflow({region}),
        acmebigdatalake: AzureDatalake({region}),
      },
    }),
});
