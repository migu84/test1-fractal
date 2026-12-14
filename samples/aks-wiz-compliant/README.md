# Compliant AKS: Azure Kubernetes Service onboarded to Wiz

An AKS cluster with the Wiz Kubernetes integration (connector, admission
controller, runtime sensor) installed on it and kept installed by Fractal. The
whole sample is one file, [`infra.ts`](infra.ts).

> **Not deployable yet.** This sample is validated by CI but left out of the
> deploy workflow until the caas-k8s agent can serve it (see
> [Not deployable yet](#not-deployable-yet)).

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

The rest of the cluster (network ranges, outbound IPs) is the Live System's to
set. The AKS agent reads no Kubernetes version parameter: AKS picks the
version.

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

## Not deployable yet

Two gaps in the caas-k8s agent, which installs the chart:

1. **No secret source on AKS.** Released agents pass Helm values to the chart
   without resolving environment-secret references. The fix in progress
   resolves them, but reads environment secrets from AWS SSM Parameter Store
   only, so on AKS the component fails before installing. An Azure secret
   source (e.g. Key Vault) is still to be decided and built.
2. **An upgrade on every pass.** The agent decides to upgrade a release by
   comparing a hash of the rendered chart. The admission controller generates
   its webhook CA and certificate at render time, so the hash changes on every
   pass: the agent would upgrade the release each time, rerunning the
   connector-creation job against Wiz and rotating the webhook certificate.
   The broker's random annotation is turned off here; the certificate needs a
   fix in the agent (or cert-manager on the cluster, which Fractal no longer
   offers).

Both are being handled in the caas-k8s repository. Until they ship, `plan`
and offline validation work; `deploy` does not. A deploy with a released agent
still creates the Standard-tier cluster, which is billed, then installs Wiz
with the references as literal text (`map[$envSecret:wiz-client-id]`) in the
API token and registry secrets: the connector-creation job fails and the
sensor cannot pull its image. Destroy the Live System if that happens.

## Prerequisites

1. The repository setup in the [root README](../../README.md).
2. A Fractal Cloud **environment** `testenvironment1`, owned by the
   organization in `infra.ts`, connected to an Azure subscription, with the
   Azure agent v8.47.0 or later (for AKS) and the caas-k8s agent (for the Helm
   install; the version that can serve this sample is not released yet, see
   above).
3. The four environment secrets above.
4. Quota for the node pool in the cluster's region: at full scale, 4 nodes of
   4 vCPUs, so 16 vCPUs of the *Standard DSv5 Family* (many subscriptions
   start at 10). The agent checks quota only for a VM size it picks itself,
   not for a declared one, so a short quota shows up as a failed scale-out.
5. The cluster able to reach Wiz outbound (`*.wiz.io`, `wizio.azurecr.io`).

## Run

From the repository root:

```bash
npx --no-install fractal-sdk validate samples/aks-wiz-compliant/infra.ts --offline
npx --no-install fractal-sdk plan     samples/aks-wiz-compliant/infra.ts
```

`deploy` and `destroy` work the same way as for every sample, once the agent
gaps above are closed.

## Updating Wiz

Change `WIZ_CHART.version` in `infra.ts` (published versions:
`https://charts.wiz.io/index.yaml`), check that `WIZ_VALUES` still matches the
chart's values, and deploy.
