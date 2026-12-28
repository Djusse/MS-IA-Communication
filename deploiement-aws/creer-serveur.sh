#!/usr/bin/env bash
#
# À lancer dans AWS CloudShell. Crée le serveur de MS IA-Communication (instance EC2,
# pare-feu, adresse IP fixe), s'y connecte et lance installer.sh.
#
#   bash creer-serveur.sh                  créer le serveur, puis installer ou mettre à jour
#   bash creer-serveur.sh --reconfigurer   changer de domaine, de dépôt ou d'e-mails autorisés
#   bash creer-serveur.sh --connexion      ouvrir seulement le terminal du serveur
#   bash creer-serveur.sh --taille         changer la puissance du serveur sans perdre de données
#   bash creer-serveur.sh --arreter        éteindre le serveur pour économiser les crédits
#   bash creer-serveur.sh --supprimer      supprimer le serveur, ses données et l'adresse IP
#
# Relancer le script ne crée pas de second serveur : il retrouve le premier par son nom.

set -Eeuo pipefail

NOM=ms-ia-communication
SOURCE=https://raw.githubusercontent.com/Djusse/MS-IA-Communication/main/deploiement-aws/installer.sh
CLE=$HOME/.ssh/$NOM
DOSSIER=$(cd "$(dirname "$0")" && pwd)
# Types proposés : nom, mémoire, coût mensuel à Paris en continu (disque et IP compris, décembre 2026).
TYPES="t3.small:2:24 c7i-flex.large:4:80 m7i-flex.large:8:88"
DISQUE=30
export AWS_PAGER=""

etape()  { printf '\n\033[1;34m== %s\033[0m\n' "$*"; }
ok()     { printf '\033[32m✓\033[0m %s\n' "$*"; }
erreur() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
trap 'printf "\n\033[31m✗ Arrêt inattendu (ligne %s). Lisez le message ci-dessus, puis relancez le script : il reprend où il en était.\033[0m\n" "$LINENO" >&2' ERR

ec2() { aws ec2 "$@" --region "$REGION" --output text; }
vide() { [ -z "$1" ] || [ "$1" = None ]; }
etiquettes() { printf 'ResourceType=%s,Tags=[{Key=Name,Value=%s}]' "$1" "$NOM"; }

ACTION=installer
OPTION=""
case "${1:-}" in
    "") ;;
    --reconfigurer) OPTION=--reconfigurer ;;
    --connexion) ACTION=connexion ;;
    --taille) ACTION=taille ;;
    --arreter) ACTION=arreter ;;
    --supprimer) ACTION=supprimer ;;
    *) erreur "Option inconnue : $1" ;;
esac

command -v aws >/dev/null || erreur "La commande aws est absente : lancez ce script dans AWS CloudShell."
REGION=${AWS_REGION:-${AWS_DEFAULT_REGION:-$(aws configure get region || true)}}
[ -n "$REGION" ] || erreur "Région AWS inconnue. Choisissez-en une en haut à droite de la console, puis rouvrez CloudShell."
export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION
compte=$(aws sts get-caller-identity --query Account --output text) || erreur "CloudShell n'est pas relié à votre compte AWS. Rouvrez-le puis réessayez."

chercher_instance() {
    instance=$(ec2 describe-instances --filters "Name=tag:Name,Values=$NOM" \
        "Name=instance-state-name,Values=pending,running,stopping,stopped" \
        --query 'Reservations[].Instances[].InstanceId')
    [ "$(wc -w <<<"$instance")" -le 1 ] || erreur "Plusieurs serveurs portent le nom $NOM dans $REGION : $instance"
}
chercher_ip() {
    read -r allocation ip < <(ec2 describe-addresses --filters "Name=tag:Name,Values=$NOM" \
        --query 'Addresses[0].[AllocationId,PublicIp]') || true
    if vide "${allocation:-}"; then allocation=""; ip=""; fi
}
reserver_ip() {
    read -r allocation ip <<<"$(ec2 allocate-address --domain vpc \
        --tag-specifications "$(etiquettes elastic-ip)" --query '[AllocationId,PublicIp]')"
    [ -n "${ip:-}" ] || erreur "AWS n'a pas attribué d'adresse IP fixe : lisez le message ci-dessus."
}
choisir_type() { # menu limité aux types que la région et l'offre gratuite acceptent -> type
    local gratuits candidat nom memoire cout i=0 noms=()
    gratuits=" $(ec2 describe-instance-types --filters Name=free-tier-eligible,Values=true \
        --query 'InstanceTypes[].InstanceType' | tr '[:space:]' ' ') "
    printf 'Puissance du serveur (coût estimé à Paris, allumé en continu) :\n'
    for candidat in $TYPES; do
        IFS=: read -r nom memoire cout <<<"$candidat"
        [[ "$gratuits" == *" $nom "* ]] || continue
        i=$((i + 1)); noms+=("$nom")
        printf '  %s) %-15s %s Go de mémoire, environ %s dollars par mois\n' "$i" "$nom" "$memoire" "$cout"
    done
    [ "$i" -gt 0 ] || erreur "Aucun type de l'offre gratuite ne convient dans la région $REGION. Choisissez une autre région."
    read -r -p "Votre choix [1] : " reponse || true
    reponse=${reponse:-1}
    [[ "$reponse" =~ ^[1-9]$ && "$reponse" -le "$i" ]] || erreur "Choix invalide : tapez un numéro entre 1 et $i."
    type=${noms[reponse - 1]}
}
chercher_instance
chercher_ip

# ------------------------------------------------------------- Suppression
if [ "$ACTION" = supprimer ]; then
    [ -n "$instance$allocation" ] || erreur "Aucun serveur $NOM dans la région $REGION."
    printf '\nCompte %s, région %s. Seront supprimés définitivement :\n' "$compte" "$REGION"
    printf '  - le serveur %s, avec la base de données, les clés et les sauvegardes qu'"'"'il contient\n' "${instance:-(déjà absent)}"
    printf '  - l'"'"'adresse IP %s\n' "${ip:-(déjà absente)}"
    read -r -p "Tapez SUPPRIMER pour confirmer : " reponse || true
    [ "${reponse:-}" = SUPPRIMER ] || erreur "Annulé, rien n'a été supprimé."
    if [ -n "$instance" ]; then
        ec2 terminate-instances --instance-ids "$instance" >/dev/null
        ec2 wait instance-terminated --instance-ids "$instance"
    fi
    [ -z "$allocation" ] || ec2 release-address --allocation-id "$allocation" >/dev/null
    groupe=$(ec2 describe-security-groups --filters "Name=group-name,Values=$NOM" --query 'SecurityGroups[0].GroupId')
    vide "$groupe" || ec2 delete-security-group --group-id "$groupe" >/dev/null
    ok "Serveur supprimé. AWS ne facture plus rien pour lui."
    exit 0
fi
[ "$ACTION" = installer ] || [ -n "$instance" ] || erreur "Aucun serveur $NOM dans la région $REGION."

if [ "$ACTION" = arreter ]; then
    ec2 stop-instances --instance-ids "$instance" >/dev/null
    ec2 wait instance-stopped --instance-ids "$instance"
    ok "Serveur éteint, données conservées. Seuls le disque et l'adresse IP restent facturés."
    printf 'Rien n'"'"'est publié tant qu'"'"'il est éteint. Pour le rallumer : bash %s --connexion\n' "$0"
    exit 0
fi
if [ "$ACTION" = taille ]; then
    choisir_type
    actuel=$(ec2 describe-instances --instance-ids "$instance" --query 'Reservations[0].Instances[0].InstanceType')
    [ "$type" != "$actuel" ] || erreur "Le serveur est déjà en $type."
    printf 'Passage de %s à %s : le site sera coupé quelques minutes.\n' "$actuel" "$type"
    ec2 stop-instances --instance-ids "$instance" >/dev/null
    ec2 wait instance-stopped --instance-ids "$instance"
    if ! ec2 modify-instance-attribute --instance-id "$instance" --instance-type "Value=$type"; then
        ec2 start-instances --instance-ids "$instance" >/dev/null
        erreur "AWS a refusé ce type. Le serveur redémarre en $actuel."
    fi
    ec2 start-instances --instance-ids "$instance" >/dev/null || erreur "AWS n'a pas pu démarrer le serveur en $type. Relancez --taille et choisissez-en un autre."
    ec2 wait instance-running --instance-ids "$instance"
    ok "Serveur en $type. Le site revient dans une à deux minutes."
    exit 0
fi

# Clé de connexion propre à ce CloudShell.
mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"
[ -f "$CLE" ] || ssh-keygen -q -t ed25519 -N "" -C "$NOM" -f "$CLE"

# ---------------------------------------------------------------- Création
if [ -z "$instance" ]; then
    etape "Création du serveur"
    choisir_type
    zones=$(ec2 describe-instance-type-offerings --location-type availability-zone \
        --filters "Name=instance-type,Values=$type" --query 'InstanceTypeOfferings[].Location')

    printf 'Compte AWS : %s\nRégion     : %s\n\nSeront créés :\n' "$compte" "$REGION"
    printf '  - une instance %s (Ubuntu 24.04, disque de %s Go)\n' "$type" "$DISQUE"
    printf '  - une adresse IP fixe et un pare-feu ouvert pour ssh, http et https\n\n'
    printf 'AWS facture ces éléments tant qu'"'"'ils existent (tarifs : https://calculator.aws).\n'
    printf 'Si vous avez déjà créé le serveur dans une autre région, répondez non et changez de région.\n'
    read -r -p "Tapez oui pour créer le serveur : " reponse || true
    [ "${reponse:-}" = oui ] || erreur "Annulé, rien n'a été créé."

    image=$(aws ssm get-parameter --region "$REGION" --output text --query Parameter.Value \
        --name /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id)

    vpc=$(ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId')
    if vide "$vpc"; then vpc=$(ec2 create-default-vpc --query Vpc.VpcId); fi
    sous_reseau=$(ec2 describe-subnets --filters "Name=vpc-id,Values=$vpc" Name=default-for-az,Values=true \
        "Name=availability-zone,Values=$(tr -s '[:space:]' , <<<"$zones" | sed 's/,$//')" --query 'Subnets[0].SubnetId')
    ! vide "$sous_reseau" || erreur "Aucun sous-réseau par défaut n'accepte $type dans $REGION. Choisissez une autre région."

    groupe=$(ec2 describe-security-groups --filters "Name=group-name,Values=$NOM" "Name=vpc-id,Values=$vpc" \
        --query 'SecurityGroups[0].GroupId')
    if vide "$groupe"; then
        groupe=$(ec2 create-security-group --group-name "$NOM" --description "$NOM" --vpc-id "$vpc" --query GroupId)
    fi
    # Un port déjà ouvert par un essai précédent n'est pas une erreur.
    for regle in tcp:22 tcp:80 tcp:443 udp:443; do
        message=$(ec2 authorize-security-group-ingress --group-id "$groupe" --protocol "${regle%:*}" \
            --port "${regle#*:}" --cidr 0.0.0.0/0 2>&1) || [[ "$message" == *InvalidPermission.Duplicate* ]] || erreur "$message"
    done
    ok "Pare-feu prêt"

    # Le nom suit la clé : un CloudShell réinitialisé en crée une nouvelle.
    nom_cle=$NOM-$(cksum < "$CLE.pub" | cut -d' ' -f1)
    if vide "$(ec2 describe-key-pairs --filters "Name=key-name,Values=$nom_cle" --query 'KeyPairs[0].KeyName')"; then
        ec2 import-key-pair --key-name "$nom_cle" --public-key-material "fileb://$CLE.pub" >/dev/null
    fi

    if [ -z "$allocation" ]; then
        reserver_ip
    fi
    ok "Adresse IP fixe : $ip"

    instance=$(ec2 run-instances --image-id "$image" --instance-type "$type" --key-name "$nom_cle" \
        --subnet-id "$sous_reseau" --security-group-ids "$groupe" --associate-public-ip-address \
        --block-device-mappings "DeviceName=/dev/sda1,Ebs={VolumeSize=$DISQUE,VolumeType=gp3,Encrypted=true,DeleteOnTermination=true}" \
        --metadata-options HttpTokens=required \
        --tag-specifications "$(etiquettes instance)" "$(etiquettes volume)" \
        --query 'Instances[0].InstanceId')
    ok "Instance créée : $instance"
    etat=pending
else
    etat=$(ec2 describe-instances --instance-ids "$instance" --query 'Reservations[0].Instances[0].State.Name')
fi

# --------------------------------------------------------------- Connexion
etape "Connexion au serveur"
if [ "$etat" = stopping ]; then ec2 wait instance-stopped --instance-ids "$instance"; etat=stopped; fi
[ "$etat" != stopped ] || ec2 start-instances --instance-ids "$instance" >/dev/null
ec2 wait instance-running --instance-ids "$instance"
if [ -z "$allocation" ]; then
    reserver_ip
fi
actuelle=$(ec2 describe-addresses --allocation-ids "$allocation" --query 'Addresses[0].InstanceId')
[ "$actuelle" = "$instance" ] || ec2 associate-address --allocation-id "$allocation" --instance-id "$instance" >/dev/null

SSH=(-i "$CLE" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o "UserKnownHostsFile=$CLE.$instance.hotes"
     -o ConnectTimeout=8 -o ServerAliveInterval=30 -o LogLevel=ERROR)
autoriser() { # si CloudShell a perdu l'ancienne clé, AWS accepte la nouvelle pendant 60 secondes
    aws ec2-instance-connect send-ssh-public-key --region "$REGION" --instance-id "$instance" \
        --instance-os-user ubuntu --ssh-public-key "file://$CLE.pub" >/dev/null 2>&1 || true
}
pret=0
for _ in $(seq 1 30); do
    if ssh "${SSH[@]}" -o BatchMode=yes "ubuntu@$ip" true 2>/dev/null; then pret=1; break; fi
    autoriser
    if ssh "${SSH[@]}" -o BatchMode=yes "ubuntu@$ip" "cat >> .ssh/authorized_keys" < "$CLE.pub" 2>/dev/null; then pret=1; break; fi
    printf '.'; sleep 8
done
[ "$pret" = 1 ] || erreur "Le serveur $ip ne répond pas encore. Attendez deux minutes puis relancez le script."
ok "Connecté à $ip"

if [ "$ACTION" = connexion ]; then
    ssh -t "${SSH[@]}" "ubuntu@$ip" || true
    exit 0
fi

# ------------------------------------------------------------ Installation
temporaire=$(mktemp -d)
trap 'rm -rf "$temporaire"' EXIT
if curl -fsSL -m 20 "$SOURCE" -o "$temporaire/installer.sh" 2>/dev/null || cp "$DOSSIER/installer.sh" "$temporaire/" 2>/dev/null; then
    scp -q "${SSH[@]}" "$temporaire/installer.sh" "ubuntu@$ip:installer.sh"
elif ! ssh "${SSH[@]}" "ubuntu@$ip" "test -f installer.sh"; then
    erreur "installer.sh est introuvable (dépôt privé ?). Chargez-le dans CloudShell avec Actions > Charger un fichier, puis relancez."
fi
if [ -f "$DOSSIER/cles.env" ]; then
    ssh "${SSH[@]}" "ubuntu@$ip" "umask 077; cat > cles.env" < "$DOSSIER/cles.env"
    rm -f "$DOSSIER/cles.env"
    ok "cles.env envoyé au serveur et retiré de CloudShell"
fi
etape "Installation de l'application"
if ! ssh -t "${SSH[@]}" "ubuntu@$ip" "bash installer.sh $OPTION"; then
    erreur "L'installation n'est pas terminée. Relancez bash $0 : elle reprendra sans rien perdre."
fi
printf '\nTerminal du serveur : bash %s --connexion\n' "$0"
