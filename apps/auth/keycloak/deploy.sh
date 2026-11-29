#!/usr/bin/env bash
set -euo pipefail

jar=$1
namespace=default
release=keycloak
theme_hash=$(sha256sum "$jar")
theme_hash=${theme_hash%% *}
config_map="keycloak-ledger-theme-${theme_hash:0:40}"

if ! helm get values "$release" --namespace "$namespace" -o json |
  jq -e '(.extraVolumes // "" | contains(".Values.ledgerThemeConfigMap")) and
    (.extraVolumeMounts // "" | contains("mountPath: /opt/keycloak/providers/3t-ledger-theme.jar"))' >/dev/null; then
  echo "Keycloak release is missing its Ledger theme volume mount." >&2
  exit 1
fi

existing=$(kubectl -n "$namespace" get configmap "$config_map" --ignore-not-found -o name)
if [[ -z "$existing" ]]; then
  kubectl -n "$namespace" create configmap "$config_map" \
    --from-file="3t-ledger-theme.jar=$jar" --dry-run=client -o json |
    kubectl patch --local -f - --type merge -p '{"immutable":true}' -o json |
    kubectl -n "$namespace" apply -f -
fi

helm upgrade "$release" keycloakx \
  --repo https://codecentric.github.io/helm-charts \
  --version 7.4.0 \
  --namespace "$namespace" \
  --reuse-values \
  --set-string "ledgerThemeConfigMap=$config_map" \
  --wait --timeout 5m --rollback-on-failure
