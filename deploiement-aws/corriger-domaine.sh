#!/usr/bin/env bash
#
# À lancer dans AWS CloudShell, dans la même région que le serveur.
# Remplace l'adresse du site par un autre nom de domaine, sans réinstaller :
# les comptes, les clés, les vidéos et la base sont conservés.
#
#   bash corriger-domaine.sh                     passe le site sur ms-ia.duckdns.org
#   bash corriger-domaine.sh autre.exemple.com   passe le site sur un autre nom
#
# Si le nouveau nom ne fonctionne pas, le script remet l'ancien.

set -Eeuo pipefail

NOM=ms-ia-communication
CLE=$HOME/.ssh/$NOM
export AWS_PAGER=""

erreur() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
trap 'printf "\n\033[31m✗ Arrêt inattendu (ligne %s) : lisez le message ci-dessus.\033[0m\n" "$LINENO" >&2' ERR

domaine=$(printf '%s' "${1:-ms-ia.duckdns.org}" | tr '[:upper:]' '[:lower:]' | sed -E 's#^https?://##; s#/.*$##')
[[ "$domaine" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$ ]] || erreur "« $domaine » n'est pas un nom de domaine valide."

command -v aws >/dev/null || erreur "La commande aws est absente : lancez ce script dans AWS CloudShell."
REGION=${AWS_REGION:-${AWS_DEFAULT_REGION:-$(aws configure get region || true)}}
[ -n "$REGION" ] || erreur "Région AWS inconnue : rouvrez CloudShell."

printf 'Recherche du serveur dans la région %s...\n' "$REGION"
read -r ip instance < <(aws ec2 describe-addresses --region "$REGION" --output text \
    --filters "Name=tag:Name,Values=$NOM" --query 'Addresses[0].[PublicIp,InstanceId]') || true
[[ "${ip:-}" =~ ^[0-9.]+$ && "${instance:-}" == i-* ]] || erreur "Aucun serveur $NOM dans $REGION. Choisissez la région où vous l'avez créé, puis rouvrez CloudShell."

mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"
[ -f "$CLE" ] || ssh-keygen -q -t ed25519 -N "" -C "$NOM" -f "$CLE"
SSH=(-i "$CLE" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o "UserKnownHostsFile=$CLE.$instance.hotes"
     -o ConnectTimeout=8 -o ServerAliveInterval=30 -o LogLevel=ERROR -o BatchMode=yes)
if ! ssh "${SSH[@]}" "ubuntu@$ip" true 2>/dev/null; then
    # CloudShell a perdu l'ancienne clé : AWS accepte la nouvelle pendant 60 secondes.
    aws ec2-instance-connect send-ssh-public-key --region "$REGION" --instance-id "$instance" \
        --instance-os-user ubuntu --ssh-public-key "file://$CLE.pub" >/dev/null || true
    ssh "${SSH[@]}" "ubuntu@$ip" "cat >> .ssh/authorized_keys" < "$CLE.pub" \
        || erreur "Le serveur $ip ne répond pas. S'il est éteint, lancez : bash creer-serveur.sh --connexion"
fi
printf 'Connecté à %s\n' "$ip"

# Tout ce qui suit s'exécute sur le serveur.
ssh "${SSH[@]}" "ubuntu@$ip" "sudo bash -s -- $domaine $ip" <<'SERVEUR' || exit 1
principal() {
    set -uo pipefail
    local domaine=$1 ip=$2 config=/opt/ms-ia-communication/serveur.env ancien ips i
    erreur() { printf '\n\033[31m✗ %s\033[0m\n' "$*"; exit 1; }
    en_ligne() { # attend jusqu'à 3 minutes le certificat et la réponse de l'application
        for i in $(seq 1 36); do
            case "$(curl -fs -m 10 "https://$1/api/" 2>/dev/null)" in *CamerFlow*) return 0 ;; esac
            sleep 5
        done
        return 1
    }
    ecrire() { # les autres réglages et les mots de passe restent tels quels
        sed -i -e "s#^DOMAINE=.*#DOMAINE=$1#" \
            -e "s#^OAUTH_REDIRECT_URI=.*#OAUTH_REDIRECT_URI=https://$1/auth/callback#" \
            -e "s#^PUBLIC_API_URL=.*#PUBLIC_API_URL=https://$1/api#" \
            -e "s#^CAMERFLOW_PUBLIC_URL=.*#CAMERFLOW_PUBLIC_URL=https://$1#" "$config"
    }

    [ -f "$config" ] && command -v ms-ia >/dev/null || erreur "L'application n'est pas installée sur ce serveur. Lancez d'abord : bash creer-serveur.sh"
    ancien=$(sed -n 's/^DOMAINE=//p' "$config")

    printf 'Vérification de %s...\n' "$domaine"
    for i in $(seq 1 20); do
        ips=$(getent ahostsv4 "$domaine" | awk '{print $1}' | sort -u | tr '\n' ' ')
        [ "$ips" = "$ip " ] && break
        [ "$i" -lt 20 ] || erreur "$domaine pointe vers « ${ips:-rien} » au lieu de $ip. Corrigez l'adresse IP chez votre fournisseur (« current ip » sur DuckDNS), puis relancez. Rien n'a changé."
        sleep 6
    done

    printf 'Changement de %s vers %s (une à trois minutes)...\n' "$ancien" "$domaine"
    cp -p "$config" "$config.ancien"
    ecrire "$domaine"
    if ms-ia up -d && en_ligne "$domaine"; then
        printf '\n\033[1;32mC'"'"'est en ligne : https://%s\033[0m\n\n' "$domaine"
        printf 'Adresse de retour à ajouter chez Google (YouTube) et Facebook :\n  https://%s/auth/callback\n' "$domaine"
        [ "$ancien" = "$domaine" ] || printf '\nL'"'"'ancienne adresse https://%s ne fonctionne plus.\n' "$ancien"
        return 0
    fi
    ms-ia logs --tail 25 https
    printf '\nLe nouveau nom ne répond pas : retour à %s...\n' "$ancien"
    cp -p "$config.ancien" "$config"
    ms-ia up -d
    en_ligne "$ancien" || erreur "L'ancienne adresse ne répond pas non plus. Copiez les messages ci-dessus dans la conversation."
    erreur "Le site est revenu sur https://$ancien. Copiez les messages ci-dessus dans la conversation."
}
principal "$@" </dev/null
exit $?
SERVEUR
