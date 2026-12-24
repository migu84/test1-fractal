# Compliant AKS: Azure Kubernetes Service onboarded to Wiz

An AKS cluster with the Wiz Kubernetes integration (connector, admission
controller, runtime sensor) installed on it and kept installed by Fractal. The
whole sample is one file, [`infra.ts`](infra.ts).

> **This sample does not work on AKS yet. Do not deploy it.** A deploy still
> creates a billed cluster and then fails on the Wiz component
> (`wiz-integration`). It needs a caas-k8s agent release that fixes how
> environment secrets in Helm values are resolved on AKS. CI only validates the
> sample offline. It is removed from the deploy workflow until the agent has the
> fix; add it back then. Read [Before you deploy](#before-you-deploy) first.

## What it provisions

```
ContainerPlatform (aks)                    AKS cluster: private API server, Standard tier,
                                           System pool of 2 to 4 Standard_D4s_v5 nodes,
                                           Entra ID access with Azure RBAC
  └─ Workload (wiz-integration)            Helm chart wiz-kubernetes-integration 0.3.101,
                                           namespace wiz, on that cluster:
       ├─ wiz-kubernetes-connector         + its Wiz broker (outbound tunnel)
       ├─ wiz-admission-controller         OPA webhook on, audit only; audit-log webhook off
       └─ wiz-sensor                       runtime sensor DaemonSet, API security on
```

**AKS only.** The cluster's locked parameters are AKS parameters, so the `aks`
component takes the `Aks` offer and no other.

What makes the cluster compliant is locked in the blueprint. Neither an
operation nor the Live System's offer configuration can change it:

- the cluster's tier, its node pool, and its Entra profile: Microsoft Entra ID
  with Azure RBAC, no Entra group made cluster admin (grant access with Azure
  role assignments on the cluster);
- the Wiz chart, version, namespace, values and the secrets it may read. With a
  chart set, the agent installs that chart and nothing else, so the Workload's
  other parameters have no effect.

The node pool list is the cluster's whole set of pools: once `nodePools` is
declared, the agent deletes every pool the list leaves out, and it refuses to
create a cluster without a `System` pool. Because the list is locked, adding or
resizing a pool is a change to `AKS_CLUSTER` in `infra.ts`, not to the Live
System. If you point this sample at a cluster that already runs, first list its
pools (`az aks nodepool list -g <resource-group> --cluster-name <cluster> -o
table`) and declare every one by its current name, `agentPoolMode` and
`machineType`. `npm run typecheck` refuses a pool without `agentPoolMode` or a
misspelled key; `validate --offline` does not.

The rest of the cluster (network ranges, outbound IPs) is the Live System's to
set. The AKS offer declares no Kubernetes version parameter: AKS picks the
version of a new cluster.

## Cluster posture: what is set, what is not

What Fractal can set on this cluster is what the Azure agent reads (v8.49.0, the
agent version SDK 3.2.1 declares for the `Aks` offer). Which of these items a Wiz policy
flags depends on the policies of your Wiz tenant; this table is the cluster's
side.

| Control | State | How |
|---|---|---|
| Private API server | On | The agent's default for a new cluster. The `Aks` offer has no setting to turn it off, so a Live System cannot, but `infra.ts` cannot lock it either |
| Microsoft Entra ID sign-in, Azure RBAC for Kubernetes, no Entra group as cluster admin | On, locked | `azureActiveDirectoryProfile` in `AKS_CLUSTER` |
| Kubernetes RBAC | On | Always, by the agent |
| Network policy | On for a cluster created now (Azure CNI powered by Cilium) | The agent, at creation; not selectable. A cluster created before this was added keeps none |
| Workload identity and OIDC issuer | On | The agent's default; not in the `Aks` offer |
| Control-plane tier | Standard (uptime SLA), locked | `managedClusterSkuTier` |
| System pool of 2 to 4 nodes, autoscaled | Locked | `nodePools` |
| Node pool OS SKU, disk size, max pods, surge, drain time, `nodeTaints`, labels | Settable, not set here (agent defaults) | Add the AKS-only keys to the pool in `AKS_CLUSTER` |
| Local Kubernetes accounts disabled | **Not set**: the agent has no parameter | Needs an agent change |
| Microsoft Defender for Containers | **Not set**: no parameter. The Wiz sensor is the runtime layer here | Needs an agent change |
| Cluster logging (Container Insights, diagnostic settings) | **Not set**: the agent can enable its monitoring add-on, but the `Aks` offer declares neither `addonProfiles` nor `externalWorkspaceResourceId`, and the sample has no Log Analytics workspace | Needs an offer change and a workspace |
| Azure Policy add-on, auto-upgrade channel, Kubernetes version | **Not set**: no parameter in the `Aks` offer | Needs an agent change |
| Host encryption, ephemeral OS disk | **Not set**: no node pool parameter | Needs an agent change |

## From the Wiz onboarding guide to this sample

| Guide step | Here |
|---|---|
| 1. Create a Wiz service account (*Complete Kubernetes Integration*) | By hand in Wiz; its Client ID and Secret become two environment secrets |
| 2. Copy the Wiz registry credentials (`wizio.azurecr.io`) | By hand in Wiz; they become two environment secrets |
| 3. `kubectl create namespace wiz` and the secrets `wiz-api-token`, `sensor-image-pull` | The agent installs into `wiz`; the chart creates both secrets, same names, from the resolved environment secrets. No Cloud Shell, no kubectl |
| 4. `helm install ... wiz-kubernetes-integration --values values.yaml -n wiz` | The `wiz-integration` component; `WIZ_VALUES` in `infra.ts` is the guide's `values.yaml` |
| 5. Check the connector is green in Wiz (*Inventory → Kubernetes Clusters*) | By hand in Wiz: there is no Wiz API access |

Deliberate differences from the guide's `values.yaml`:

- **Broker instead of a public API endpoint.** The guide disables the broker and
  sets `apiServerEndpoint` to the cluster's public URL. A Fractal AKS cluster's
  API server is private, so Wiz could not reach it; the connector's broker
  (the chart's default) opens an outbound tunnel instead, and the endpoint
  defaults to the in-cluster one. Nothing cluster-specific is hard-coded. The
  guide's top-level `wiz-broker: {enabled: false}` is dropped: chart 0.3.101
  has no such dependency, so it did nothing.
- **The chart creates the secrets** (`secret.create: true`,
  `imagePullSecret.create: true`) from environment-secret references, instead
  of expecting them to be created by hand.
- **The admission controller audits, it never blocks**
  (`webhook.policyEnforcementMethod: AUDIT`), whatever each Wiz policy's own
  action is. The webhook sees the creation and update of pods, deployments,
  services, namespaces and more in every namespace but `kube-system`,
  `kube-node-lease` and `wiz`. If a Wiz admin set a policy to Block, it would
  also reject what Fractal installs on this cluster later, and those components
  would fail. Moving to `BLOCK` is a decision to take with the namespaces
  Fractal deploys into excluded from the webhook.
- **The broker's `rollme` annotation is off.** It is a random value on every
  render, which the agent would read as drift and upgrade the release for.

The connector name is left to Wiz.

## Environment secrets

Created once on the Fractal environment (`testenvironment1`); `infra.ts` holds
only their short names. They are never parameters and never in this
repository.

| Short name | Value (from Wiz) |
|---|---|
| `wiz-client-id` | Service account Client ID (step 1) |
| `wiz-client-token` | Service account Client Secret (step 1) |
| `wiz-registry-username` | Registry username, `wizio-repo-...` (step 2) |
| `wiz-registry-password` | Registry password (step 2) |

Once resolved, the values are stored in the cluster, in namespace `wiz`: in
the two Kubernetes secrets the chart creates, and in every revision of Helm's
release record (Helm keeps the values of each revision). The guide keeps them
out of Helm: it creates the two secrets with kubectl and its values hold no
credential. Anyone who can read Secrets in `wiz` can read both.

Helm never deletes hook resources, and the chart makes several of them for its
connector-creation job: the Secrets `wiz-api-token` (with the Wiz credentials),
`wiz-integration-connector`, `wiz-cluster-reader-token` and
`wiz-integration-wiz-admission-controller-cert`, the ServiceAccounts
`wiz-cluster-reader` and `wiz-auto-modify-connector`, and the Role and
RoleBinding `wiz-auto-modify-connector`. Destroying the `wiz-integration`
component alone leaves them all in namespace `wiz`; if the cluster stays,
remove them with `kubectl delete namespace wiz`. Destroying the whole Live
System deletes the cluster with them.

## Before you deploy

**On AKS the Wiz component fails today.** The Wiz credentials are
environment-secret references inside the Helm values. The caas-k8s agent, which
installs the chart, must resolve them, and on AKS no released version does: it
reads the Live System's environment name from the wrong field. The cluster is
created first, and is billed; then `wiz-integration` fails with:

```text
resolving helmValues: helmValues references environment secrets, but the live system names no environment to read them from
```

If you see this error, destroy the Live System. The sample needs a caas-k8s
release with the fix.

The sample also relies on what v2.5.0 and v2.6.1 changed. On AKS, those changes
are not enough on their own. Two things changed in v2.5.0:

1. **Secrets in Helm values are resolved.** Any value of
   `helmValues`, at any depth and inside lists, may be
   `{"$envSecret": "<shortName>"}`; the agent replaces it before the chart is
   installed or upgraded. Every short name must be listed in
   `environmentSecretShortNames` (`infra.ts` lists exactly the four), or the
   agent refuses it before it reads or installs anything. On AKS the agent is
   meant to read each secret from the management environment's Key Vault
   (`AZURE_KEY_VAULT_URL`), where the Azure agent stores it as `secret-<id>`,
   with its own managed identity; today it fails with the error above before it
   gets there.
2. **No upgrade on every pass.** The agent used to decide an upgrade from a hash
   of the rendered chart, and the admission controller generates its webhook
   certificate at render time, so every pass upgraded the release, rerunning
   the connector-creation job against Wiz and rotating the certificate. It now
   decides from the chart, the release, the values with the references
   unresolved, and the versions of the secrets read, so an unchanged
   Live System is left alone.

v2.6.1 adds two safeguards: a resolved value is redacted from Helm errors in
every form it takes once rendered, and a `$envSecret` map with any other key is
refused.

An agent older than v2.5.0 does neither. A deploy with one still creates the
Standard-tier cluster, which is billed, then installs Wiz with the references as
literal text (`map[$envSecret:wiz-client-id]`) in the API token and registry
secrets: the connector-creation job fails and the sensor cannot pull its image.
Destroy the Live System if that happens.

Once the agent can read the secrets on AKS, it is meant to wait on the first
deploy, not fail, while an environment secret does not exist yet or while its
Key Vault grant is not in place; the component stays in progress and names the
secret.

## Prerequisites

Meeting these does not make a deploy work on AKS today: see
[Before you deploy](#before-you-deploy).

1. The repository setup in the [root README](../../README.md).
2. A Fractal Cloud **environment** `testenvironment1`, owned by the
   organization in `infra.ts`, connected to an Azure subscription, with the
   Azure agent v8.49.0 or later (the version SDK 3.2.1 declares for the AKS
   offer) and the caas-k8s agent (for the Helm install).
3. The environment's caas-k8s agent on a release that fixes the error in
   [Before you deploy](#before-you-deploy) (none is available yet), configured
   with `AZURE_KEY_VAULT_URL`, the Key Vault of the management environment.
   Environment secrets are read from this Key Vault; HashiCorp Vault
   (`VAULT_ADDR`) cannot serve them.
4. The four environment secrets above, created on the environment.
5. The caas-k8s agent's managed identity holding *Key Vault Secrets User* on
   each of the four secrets in the Key Vault. The Azure agent grants it, once
   the component lists the secret in `environmentSecretShortNames`; until the
   grant is in place the deploy waits and names the missing grant. A Key Vault
   firewall or private-endpoint rule, or a disabled secret, fails the component
   instead, since no grant lifts it.
6. The caas-k8s agent's `ARIA_CLIENT_ID` holding the environment's view scope:
   the agent lists the environment's secrets (names and ids, never values) to
   find each secret's Key Vault name, and a list the control plane refuses
   holds the component, naming that scope.
7. Quota for the node pool in the cluster's region: at full scale, 4 nodes of
   4 vCPUs, so 16 vCPUs of the *Standard DSv5 Family* (many subscriptions
   start at 10). The agent checks quota only for a VM size it picks itself,
   not for a declared one, so a short quota shows up as a failed scale-out.
8. The cluster able to reach Wiz outbound (`*.wiz.io`, `wizio.azurecr.io`).

## Run

From the repository root:

```bash
npm run typecheck
npx --no-install fractal-sdk validate samples/aks-wiz-compliant/infra.ts --offline
npx --no-install fractal-sdk plan     samples/aks-wiz-compliant/infra.ts
```

`deploy` and `destroy` are run the same way as for every sample, but do not
`deploy` this one on AKS until the environment's caas-k8s agent has the fix
(see [Before you deploy](#before-you-deploy)).

## Updating Wiz

Change `WIZ_CHART.version` in `infra.ts` (published versions:
`https://charts.wiz.io/index.yaml`), check that `WIZ_VALUES` still matches the
chart's values, and, once the agent has the fix, deploy.
