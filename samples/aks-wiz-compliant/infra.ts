// A compliant AKS cluster: Azure Kubernetes Service, onboarded to Wiz.
//
// From the repository root:
//
//   npm ci --ignore-scripts
//   npx --no-install fractal-sdk validate samples/aks-wiz-compliant/infra.ts --offline
//   npx --no-install fractal-sdk plan     samples/aks-wiz-compliant/infra.ts
//
// The Wiz credentials travel as environment-secret references inside the Helm
// values. The caas-k8s agent resolves them before it installs the chart, at any
// depth of the values and inside lists, and on AKS it reads them from its Key
// Vault. That needs caas-k8s agent v2.5.0 or later (v2.6.1 recommended): an
// older agent installs Wiz with the references as literal text, after it has
// created the (billed) cluster. Check the agent version and the other
// prerequisites in "Before you deploy" in the sample's README first.
//
// AKS only: the cluster's locked tier, node pool and Entra profile are AKS
// parameters, so the `aks` component takes the Aks offer and no other.
//
// What the Wiz onboarding guide asks for, and where each step lives here:
//
//   1. Wiz service account (Complete Kubernetes Integration)  -> environment
//      secrets WIZ_SECRETS.clientId / .clientToken (created in Wiz, by hand)
//   2. Wiz registry credentials (wizio.azurecr.io)            -> environment
//      secrets WIZ_SECRETS.registryUsername / .registryPassword (by hand)
//   3. Namespace `wiz` and the two Kubernetes secrets          -> the agent
//      installs the chart into `wiz`; the chart creates both secrets from the
//      resolved references (no kubectl, no Cloud Shell)
//   4. Helm chart wiz-kubernetes-integration                   -> the
//      `wiz-integration` component, its values locked in the blueprint
//   5. Validation (connector green in Wiz Inventory)           -> by hand, in
//      Wiz: there is no Wiz API access
//
// No secret is ever a parameter: the four values above are created once on the
// Fractal environment and only their short names appear in this file.
import {
  Aks,
  ContainerPlatform,
  K8sWorkload,
  Workload,
  createFractal,
  guardrail,
  secretRef,
  type AksNodePool,
} from '@fractal_cloud/sdk';
import {defineDeployment} from '@fractal_cloud/sdk/deployment';

// The organization that owns the bounded context and the environment.
const owner = {
  ownerType: 'Organizational',
  ownerId: 'e23fb672-f8f3-4780-ae8b-134a6f58db33',
};

// The Azure region of the cluster: the region of the environment's agent.
const region = 'westeurope';

// The cluster's shape and access, locked. These are AKS parameters: the AKS
// agent creates no cluster without a control-plane tier and a System node pool,
// and assumes neither. Standard is the tier with an uptime SLA (Free has none).
// Two nodes at least, so the Wiz sensor DaemonSet, admission controller,
// connector and broker are never all on one node; the pool starts at two,
// since AKS refuses an autoscaled pool whose count is below its minimum (the
// agent's default count is 1). Access to the cluster is through Microsoft
// Entra ID with Azure RBAC, and no Entra group is made cluster admin: the
// Live System cannot turn either off.
//
// This list is the cluster's whole set of node pools. Once `nodePools` is
// declared, the agent deletes every pool of the cluster that the list leaves
// out, and it refuses to create a cluster without a `System` pool. The list is
// locked, so adding or resizing a pool is a change to this file, never to the
// Live System. Before pointing this file at a cluster that already runs, list
// every pool it has (`az aks nodepool list -g <resource-group>
// --cluster-name <cluster> -o table`) and declare each one by its current name,
// agentPoolMode and machineType.
//
// The `satisfies` clauses make the compiler (`npm run typecheck`) refuse a pool
// without `agentPoolMode`, a misspelled key and an unknown tier.
// `fractal-sdk validate --offline` does not: it passes a pool that declares no
// `agentPoolMode` and a `nodePools` key spelled wrong, which the agent then
// refuses at deploy time.
//
// Everything else on the cluster (network ranges, outbound IPs) is the Live
// System's to set. The AKS offer declares no Kubernetes version, so there is
// none to lock.
const AKS_CLUSTER = {
  managedClusterSkuTier: 'Standard',
  nodePools: [
    {
      name: 'system',
      agentPoolMode: 'System',
      machineType: 'Standard_D4s_v5',
      initialNodeCount: 2,
      minNodeCount: 2,
      maxNodeCount: 4,
      autoscalingEnabled: true,
    },
  ] satisfies readonly AksNodePool[],
  azureActiveDirectoryProfile: {
    managed: true,
    enableAzureRbac: true,
    adminGroupObjectIDs: [],
  },
} satisfies {
  managedClusterSkuTier: 'Free' | 'Standard' | 'Premium';
  nodePools: readonly AksNodePool[];
  azureActiveDirectoryProfile: {
    managed: boolean;
    enableAzureRbac: boolean;
    adminGroupObjectIDs: readonly string[];
  };
};

// Environment secrets (short names), created on the Fractal environment before
// the first deploy. Values come from the Wiz console; see the README.
const WIZ_SECRETS = {
  /** Wiz service account Client ID (guide step 1). */
  clientId: 'wiz-client-id',
  /** Wiz service account Client Secret (guide step 1). */
  clientToken: 'wiz-client-token',
  /** Wiz registry username, wizio-repo-... (guide step 2). */
  registryUsername: 'wiz-registry-username',
  /** Wiz registry password (guide step 2). */
  registryPassword: 'wiz-registry-password',
} as const;

// The Wiz Kubernetes integration chart, pinned. The chart's own repository;
// https://wiz-sec.github.io/charts redirects here.
const WIZ_CHART = {
  repo: 'https://charts.wiz.io',
  chart: 'wiz-kubernetes-integration',
  version: '0.3.101',
  namespace: 'wiz',
} as const;

// The values of guide step 4, with these deliberate differences:
//
// - The chart creates the two Kubernetes secrets of step 3 itself
//   (`secret.create: true`) from environment-secret references, instead of
//   expecting them to be made by hand with kubectl. Their names are the guide's.
// - The connector reaches the API server through the Wiz broker (the chart's
//   default), not through a public `apiServerEndpoint`. A Fractal AKS cluster is
//   private, so Wiz cannot call its API server from outside; the broker opens
//   an outbound tunnel instead, and the endpoint defaults to the in-cluster one.
//   This also removes the cluster-specific URL the guide hard-codes. The
//   guide's top-level `wiz-broker: {enabled: false}` is dropped: chart 0.3.101
//   has no such dependency, so the key did nothing.
// - The admission controller only audits (`policyEnforcementMethod: AUDIT`),
//   whatever each Wiz policy says. Its webhook sees the creation and update of
//   pods, deployments, services, namespaces and more in every namespace but
//   kube-system, kube-node-lease and wiz, so a Wiz policy set to Block would
//   also reject what Fractal installs on this cluster later. Moving to BLOCK is
//   a decision to take with the namespaces Fractal deploys into excluded.
// - The broker's random `rollme` annotation is off. It changes the rendered
//   chart on every render, which the agent reads as drift.
//
// The connector name is left to Wiz (`clusterDisplayName` and `connectorName`
// unset): the values are locked, so they cannot vary per Live System.
const WIZ_VALUES = {
  global: {
    wizApiToken: {
      clientId: secretRef(WIZ_SECRETS.clientId),
      clientToken: secretRef(WIZ_SECRETS.clientToken),
      // Commercial Wiz.
      clientEndpoint: '',
      secret: {create: true, name: 'wiz-api-token'},
    },
  },
  'wiz-kubernetes-connector': {
    enabled: true,
    autoCreateConnector: {clusterFlavor: 'AKS'},
    // The connector's broker: enabled by default; only its annotation is set.
    'wiz-broker': {rollmeAnnotation: {enabled: false}},
  },
  'wiz-admission-controller': {
    enabled: true,
    kubernetesAuditLogsWebhook: {enabled: false},
    opaWebhook: {enabled: true},
    webhook: {policyEnforcementMethod: 'AUDIT'},
  },
  'wiz-sensor': {
    enabled: true,
    imagePullSecret: {
      create: true,
      name: 'sensor-image-pull',
      username: secretRef(WIZ_SECRETS.registryUsername),
      password: secretRef(WIZ_SECRETS.registryPassword),
    },
    apiSecurity: {enabled: true},
  },
};

// Sets each parameter on a component and locks it, so neither an operation nor
// the Live System's offer configuration can change it. Apply it last, after
// every other builder call on the node.
const locked = <N extends {readonly state: Parameters<typeof guardrail>[0]}>(
  node: N,
  params: Record<string, unknown>,
): N => ({
  ...node,
  state: Object.entries(params).reduce(
    (state, [key, value]) => guardrail(state, key, value),
    node.state,
  ),
});

// The blueprint: the cluster, and the Wiz integration installed on it. What
// makes the cluster compliant is locked and is not the application team's
// choice: the cluster's tier, node pool and Entra profile (AKS_CLUSTER), and
// the integration's chart, version, namespace, values and the secrets it may
// read. Once `helmChart` is set the agent installs that chart and nothing else,
// so the Workload's other parameters have no effect.
const fractal = createFractal({
  id: 'aks-wiz-compliant',
  version: {major: 1, minor: 0, patch: 0},
  description:
    'An AKS cluster onboarded to Wiz: the Wiz connector, admission controller ' +
    'and runtime sensor, installed and kept installed by Fractal. AKS only.',
  boundedContextId: {...owner, name: 'kubernetes-platform'},
  blueprint: bp => {
    const cluster = bp.add(
      locked(
        ContainerPlatform({id: 'aks', displayName: 'Compliant AKS cluster'}),
        AKS_CLUSTER,
      ),
    );
    // Depends on the cluster: installed once it is Active, onto that cluster.
    const wiz = bp.add(
      locked(
        Workload({
          id: 'wiz-integration',
          displayName: 'Wiz Kubernetes integration',
        }).dependsOn(cluster),
        {
          namespace: WIZ_CHART.namespace,
          helmRepo: WIZ_CHART.repo,
          helmChart: WIZ_CHART.chart,
          helmVersion: WIZ_CHART.version,
          helmValues: WIZ_VALUES,
          // The environment secrets the component may read: exactly the ones
          // its values reference. The caas-k8s agent (v2.5.0 or later) refuses,
          // before it installs anything, a reference whose short name is not in
          // this list.
          environmentSecretShortNames: Object.values(WIZ_SECRETS),
        },
      ),
    );
    return {cluster, wiz};
  },
});

// The deployment: AKS for the cluster, the caas-k8s Kubernetes workload (Helm
// path) for the integration, and the environment to deploy to.
export default defineDeployment({
  fractal,
  liveSystem: fractal.specialize().toLiveSystem({
    name: 'aks-wiz-compliant',
    environment: {...owner, name: 'testenvironment1'},
    select: {
      aks: Aks({region}),
      'wiz-integration': K8sWorkload({}),
    },
  }),
});
