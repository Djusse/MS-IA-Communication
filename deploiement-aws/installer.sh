#!/usr/bin/env bash
#
# Installe ou met à jour MS IA-Communication sur une instance EC2 Ubuntu.
#
#   bash installer.sh                 première installation, puis mises à jour
#   bash installer.sh --reconfigurer  changer de domaine, de dépôt ou d'e-mails autorisés
#
# Le script peut être relancé sans risque : la base, les clés et le certificat
# sont conservés.

set -Eeuo pipefail

[ "$EUID" -eq 0 ] || exec sudo bash "$0" "$@"

BASE=/opt/ms-ia-communication
APP=$BASE/app
CLES=$BASE/cles.env
SERVEUR=$BASE/serveur.env
CLE_DEPOT=$BASE/cle_depot
SAUVEGARDES=$BASE/sauvegardes
DOSSIER_SCRIPT=$(cd "$(dirname "$0")" && pwd)

etape()   { printf '\n\033[1;34m== %s\033[0m\n' "$*"; }
ok()      { printf '\033[32m✓\033[0m %s\n' "$*"; }
alerte()  { printf '\033[33m!\033[0m %s\n' "$*"; }
erreur()  { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
trap 'printf "\n\033[31m✗ Arrêt inattendu (ligne %s). Corrigez le message ci-dessus puis relancez le script.\033[0m\n" "$LINENO" >&2' ERR

# Lit une valeur dans un fichier NOM=valeur, sans jamais exécuter le fichier.
lire() { [ -f "$1" ] && sed -n "s/^$2=//p" "$1" | tail -n 1 || true; }

demander() { # demander "question" "valeur par défaut" -> REPONSE
    local suffixe=""
    [ -z "$2" ] || suffixe=" [$2]"
    read -r -p "$1$suffixe : " REPONSE || erreur "Réponse attendue : lancez le script dans un terminal."
    REPONSE=$(printf '%s' "${REPONSE:-$2}" | tr -d '[:space:]')
}

RECONFIGURER=0
case "${1:-}" in
    "") ;;
    --reconfigurer) RECONFIGURER=1 ;;
    *) erreur "Option inconnue : $1 (seule option : --reconfigurer)" ;;
esac

# ---------------------------------------------------------------- Système
etape "1/7 Vérification de l'instance"

. /etc/os-release
[ "${ID:-}" = ubuntu ] || erreur "Ce script est prévu pour Ubuntu. Recréez l'instance avec l'image « Ubuntu Server LTS »."

memoire_mo=$(awk '/^MemTotal/ {print int($2/1024)}' /proc/meminfo)
libre_go=$(df --output=avail -BG / | tail -n 1 | tr -dc '0-9')
[ "$memoire_mo" -ge 1800 ] || erreur "Mémoire insuffisante (${memoire_mo} Mo). Il faut au moins 2 Go (t3.small)."
[ -d "$APP" ] || [ "$libre_go" -ge 12 ] || erreur "Il reste ${libre_go} Go sur le disque. Prévoyez un disque de 30 Go."
ok "Ubuntu $VERSION_ID, ${memoire_mo} Mo de mémoire, ${libre_go} Go libres"

mkdir -p "$BASE" "$SAUVEGARDES"
chmod 700 "$BASE" "$SAUVEGARDES"

# Marge de mémoire pour la construction et le montage des vidéos.
if [ -z "$(swapon --noheadings --show 2>/dev/null)" ] && [ ! -f /swapfile ]; then
    if fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile; then
        echo '/swapfile none swap sw 0 0' >> /etc/fstab
        ok "4 Go de mémoire d'échange ajoutés"
    else
        rm -f /swapfile
        [ "$memoire_mo" -ge 3500 ] || erreur "La mémoire d'échange est indispensable sur un serveur de ${memoire_mo} Mo, et sa création a échoué."
        alerte "Mémoire d'échange non ajoutée, l'installation continue"
    fi
fi

# ---------------------------------------------------------------- Docker
etape "2/7 Installation de Docker"
if ! docker compose version >/dev/null 2>&1 || ! docker buildx version >/dev/null 2>&1 || ! command -v git >/dev/null; then
    export DEBIAN_FRONTEND=noninteractive
    # L'instance termine parfois ses propres mises à jour juste après sa création.
    apt-get -o DPkg::Lock::Timeout=600 update -q
    paquets="git curl openssl ca-certificates openssh-client"
    command -v docker >/dev/null || paquets="$paquets docker.io"
    docker compose version >/dev/null 2>&1 || paquets="$paquets docker-compose-v2"
    docker buildx version >/dev/null 2>&1 || paquets="$paquets docker-buildx"
    # shellcheck disable=SC2086
    apt-get -o DPkg::Lock::Timeout=600 install -y -q $paquets
fi
systemctl enable --now docker >/dev/null 2>&1 || true
docker info >/dev/null 2>&1 || erreur "Docker ne démarre pas. Consultez : sudo systemctl status docker"
ok "$(docker --version)"

# ---------------------------------------------------------------- GitHub
etape "3/7 Téléchargement du code depuis GitHub"
depot=$(lire "$SERVEUR" DEPOT)
if [ -z "$depot" ] || [ "$RECONFIGURER" = 1 ]; then
    demander "Dépôt GitHub" "${depot:-Djusse/MS-IA-Communication}"
    depot=${REPONSE#https://}; depot=${depot#git@}; depot=${depot#github.com}; depot=${depot#[:/]}
    depot=${depot%/}; depot=${depot%.git}
fi
[[ "$depot" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || erreur "Dépôt « $depot » invalide. Forme attendue : compte/depot"

export GIT_TERMINAL_PROMPT=0
url="https://github.com/$depot.git"
if ! git ls-remote "$url" HEAD >/dev/null 2>&1; then
    # Dépôt privé : l'instance reçoit sa propre clé, en lecture seule.
    url="git@github.com:$depot.git"
    [ -f "$CLE_DEPOT" ] || ssh-keygen -q -t ed25519 -N "" -C "serveur-ms-ia-communication" -f "$CLE_DEPOT"
    export GIT_SSH_COMMAND="ssh -i $CLE_DEPOT -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=$BASE/known_hosts"
    until git ls-remote "$url" HEAD >/dev/null 2>"$BASE/erreur-git.txt"; do
        printf '\nLe dépôt est privé (ou son nom est inexact). Autorisez cette instance à le lire :\n'
        printf '  1. Ouvrez https://github.com/%s/settings/keys/new\n' "$depot"
        printf '  2. Title : serveur AWS. Dans Key, collez toute cette ligne :\n\n'
        cat "$CLE_DEPOT.pub"
        printf '\n  3. Laissez « Allow write access » décoché, puis cliquez sur « Add key ».\n\n'
        read -r -p "Appuyez sur Entrée quand c'est fait (Ctrl+C pour arrêter) " _ || erreur "$(cat "$BASE/erreur-git.txt")"
    done
fi

branche=$(lire "$SERVEUR" BRANCHE)
[ -n "$branche" ] || branche=$(git ls-remote --symref "$url" HEAD | sed -n 's#^ref: refs/heads/\(.*\)\tHEAD$#\1#p')
[ -n "$branche" ] || erreur "Le dépôt $depot est vide. Envoyez d'abord le code sur GitHub."
if [ "$RECONFIGURER" = 1 ]; then demander "Branche à installer" "$branche"; branche=$REPONSE; fi
[ -d "$APP/.git" ] || git init -q "$APP"
git -C "$APP" fetch -q --depth 1 "$url" "$branche" || erreur "Branche « $branche » introuvable dans $depot."
git -C "$APP" reset -q --hard FETCH_HEAD
[ -f "$APP/deploiement-aws/docker-compose.aws.yml" ] || erreur "Le dossier deploiement-aws manque dans $depot (branche $branche). Envoyez la version 9 du projet sur GitHub."
ok "$depot, branche $branche, $(git -C "$APP" log -1 --format='version %h du %cd' --date=format:'%d/%m/%Y')"

# ---------------------------------------------------------------- Clés
etape "4/7 Clés des services"
importer_cles() { # nettoie le fichier reçu et ne garde que les noms connus
    local modele=$APP/deploiement-aws/cles.env.example nom valeur temporaire
    temporaire=$(mktemp "$BASE/cles.XXXXXX")
    while IFS= read -r nom; do
        valeur=$(tr -d '\r' < "$1" | sed -n "s/^$nom=//p" | tail -n 1)
        valeur=$(printf '%s' "$valeur" | sed -E "s/^[[:space:]]+//; s/[[:space:]]+$//; s/^\"(.*)\"$/\1/; s/^'(.*)'$/\1/")
        case "$valeur" in *'$'*|*'#'*) valeur="'$valeur'" ;; esac
        [ -n "$valeur" ] || case "$nom" in
            GROQ_MODEL|MINIO_SECURE|MINIO_REGION|MINIO_PUBLIC_READ|MINIO_PUBLIC_URL_STYLE|ZERNIO_BASE_URL|ZERNIO_TIMEOUT_SECONDS|APP_TIMEZONE|PIPELINE_MAX_CONCURRENCY)
                valeur=$(lire "$modele" "$nom") ;;
            MINIO_EXTERNAL_ENDPOINT) valeur=$(lire "$temporaire" MINIO_ENDPOINT) ;;
        esac
        printf '%s=%s\n' "$nom" "$valeur" >> "$temporaire"
    done < <(tr -d '\r' < "$modele" | sed -n 's/^\([A-Z_0-9]*\)=.*/\1/p')
    for nom in MINIO_ENDPOINT MINIO_ACCESS_KEY MINIO_SECRET_KEY MINIO_BUCKET; do
        case "$(lire "$temporaire" "$nom")" in
            ""|*VOTRE_*|*CHANGE_ME*) rm -f "$temporaire"; erreur "$nom n'est pas rempli dans cles.env. Complétez-le puis relancez le script." ;;
        esac
    done
    if [ -z "$(lire "$temporaire" GEMINI_API_KEY)$(lire "$temporaire" GROQ_API_KEY)" ]; then
        alerte "Ni GEMINI_API_KEY ni GROQ_API_KEY : aucun texte ne pourra être rédigé"
    fi
    chmod 600 "$temporaire"
    [ ! -f "$CLES" ] || cp -p "$CLES" "$CLES.ancien"
    mv "$temporaire" "$CLES"
}

if [ -f "$DOSSIER_SCRIPT/cles.env" ] && [ "$DOSSIER_SCRIPT" != "$BASE" ]; then
    importer_cles "$DOSSIER_SCRIPT/cles.env"
    rm -f "$DOSSIER_SCRIPT/cles.env"
    ok "Clés enregistrées dans $CLES (la copie de départ est supprimée)"
elif [ ! -f "$CLES" ]; then
    printf 'Le fichier cles.env est absent. Collez ici tout son contenu,\npuis tapez FIN seul sur une ligne et appuyez sur Entrée :\n\n'
    colle=$(mktemp "$BASE/colle.XXXXXX")
    while IFS= read -r ligne && [ "${ligne%$'\r'}" != FIN ]; do printf '%s\n' "$ligne"; done > "$colle"
    if ! (importer_cles "$colle"); then rm -f "$colle"; exit 1; fi
    rm -f "$colle"
    ok "Clés enregistrées dans $CLES"
else
    ok "Clés déjà présentes dans $CLES"
fi

# ---------------------------------------------------------------- Domaine
etape "5/7 Adresse du site"
ip_publique() {
    local jeton ip=""
    jeton=$(curl -s -m 3 -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' || true)
    [ -z "$jeton" ] || ip=$(curl -s -m 3 -H "X-aws-ec2-metadata-token: $jeton" http://169.254.169.254/latest/meta-data/public-ipv4 || true)
    [[ "$ip" =~ ^[0-9.]+$ ]] || ip=$(curl -s -m 10 https://checkip.amazonaws.com || true)
    [[ "$ip" =~ ^[0-9.]+$ ]] || erreur "Cette instance n'a pas d'adresse IP publique. Associez-lui une adresse IP élastique."
    printf '%s' "$ip"
}
ip=$(ip_publique)
domaine=$(lire "$SERVEUR" DOMAINE)
emails=$(lire "$SERVEUR" INSCRIPTION_EMAILS)

# L'adresse provisoire contient l'IP : elle doit suivre un changement d'IP.
if [[ "$domaine" == *.sslip.io && "$domaine" != "${ip//./-}.sslip.io" ]]; then
    alerte "L'adresse IP a changé : $domaine devient ${ip//./-}.sslip.io"
    domaine=${ip//./-}.sslip.io
fi

if [ -z "$domaine" ] || [ "$RECONFIGURER" = 1 ]; then
    printf 'Adresse IP publique : %s\n' "$ip"
    printf 'Indiquez votre nom de domaine. Si vous n'"'"'en avez pas, deux solutions gratuites :\n'
    printf '  - créez un nom sur https://www.duckdns.org avec l'"'"'IP ci-dessus, puis tapez-le (exemple : ms-ia.duckdns.org) ;\n'
    printf '  - ou appuyez sur Entrée pour utiliser l'"'"'adresse automatique proposée.\n'
    while :; do
        demander "Nom de domaine" "${domaine:-${ip//./-}.sslip.io}"
        propose=$(printf '%s' "$REPONSE" | tr '[:upper:]' '[:lower:]' | sed -E 's#^https?://##; s#/.*$##')
        if ! [[ "$propose" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$ ]]; then
            alerte "« $propose » n'est pas un nom de domaine valide"; continue
        fi
        ips=$(getent ahostsv4 "$propose" | awk '{print $1}' | sort -u | tr '\n' ' ' || true)
        [ "$ips" = "$ip " ] && break
        alerte "$propose pointe vers « ${ips:-rien} » au lieu de $ip."
        printf '  Chez votre fournisseur de domaine (ou sur DuckDNS, case « current ip »), indiquez :\n'
        printf '  %s  ->  %s   puis attendez quelques minutes.\n' "$propose" "$ip"
        printf '  Entrez à nouveau le domaine pour revérifier, ou %s pour commencer sans lui.\n' "${ip//./-}.sslip.io"
    done
    domaine=$propose

    printf '\nLe site sera visible sur Internet. Qui peut y créer un compte ?\n'
    printf 'Indiquez les e-mails autorisés, séparés par des virgules (@exemple.com autorise tout un domaine).\n'
    printf 'Tapez « tous » pour laisser l'"'"'inscription ouverte à tout le monde.\n'
    while :; do
        demander "E-mails autorisés" "$emails"
        [ -n "$REPONSE" ] || { alerte "Indiquez au moins votre e-mail, ou « tous »"; continue; }
        [ "$REPONSE" = tous ] && { emails=; break; }
        [[ "$REPONSE" =~ ^[A-Za-z0-9@._%+,-]+$ && "$REPONSE" == *@* ]] && { emails=$REPONSE; break; }
        alerte "Liste d'e-mails invalide"
    done
fi
ok "https://$domaine"

# Mots de passe : créés une seule fois, puis conservés.
garder() { local v; v=$(lire "$SERVEUR" "$1"); printf '%s' "${v:-$2}"; }
cle_fernet=$(openssl rand -base64 32 | tr '+/' '-_')
nouveau=$(mktemp "$BASE/serveur.XXXXXX")
cat > "$nouveau" <<FIN
# Créé par installer.sh. À garder secret, ne pas modifier les mots de passe.
DOSSIER_SERVEUR=$BASE
DEPOT=$depot
BRANCHE=$branche
DOMAINE=$domaine
INSCRIPTION_EMAILS=$emails
FRONTEND_PORT=127.0.0.1:8080
OAUTH_REDIRECT_URI=https://$domaine/auth/callback
PUBLIC_API_URL=https://$domaine/api
CAMERFLOW_PUBLIC_URL=https://$domaine
MYSQL_DATABASE=camerflowvideo
MYSQL_USER=camerflowvideo_user
MYSQL_ROOT_PASSWORD=$(garder MYSQL_ROOT_PASSWORD "$(openssl rand -hex 24)")
MYSQL_PASSWORD=$(garder MYSQL_PASSWORD "$(openssl rand -hex 24)")
SECRET_KEY=$(garder SECRET_KEY "$(openssl rand -hex 32)")
OAUTH_ENCRYPTION_KEY=$(garder OAUTH_ENCRYPTION_KEY "$cle_fernet")
FIN
chmod 600 "$nouveau"
mv "$nouveau" "$SERVEUR"

# Commande ms-ia : docker compose avec les bons fichiers, quel que soit le dossier.
cat > /usr/local/bin/ms-ia <<FIN
#!/bin/sh
# Exemples : ms-ia ps | ms-ia logs --tail 100 backend | ms-ia restart
[ "\$(id -u)" -eq 0 ] || exec sudo "\$0" "\$@"
cd $APP && exec docker compose --env-file $CLES --env-file $SERVEUR \\
    -f docker-compose.yml -f deploiement-aws/docker-compose.aws.yml "\$@"
FIN
chmod 755 /usr/local/bin/ms-ia
ms-ia config --quiet || erreur "Configuration incorrecte : lisez le message ci-dessus."

# Un port fermé dans le groupe de sécurité AWS se traduit par une absence de réponse.
port_ferme() { local rc=0; curl -s -o /dev/null --connect-timeout 5 "http://$ip:$1" || rc=$?; [ "$rc" = 28 ]; }
while port_ferme 80 || port_ferme 443; do
    alerte "Les ports 80 et 443 semblent fermés. Dans la console AWS : EC2 > Instances > votre instance >"
    printf '  Sécurité > groupe de sécurité > Modifier les règles entrantes : ajoutez HTTP et HTTPS depuis 0.0.0.0/0.\n'
    demander "Entrée pour revérifier, ou « suite » pour continuer quand même" ""
    [ "$REPONSE" = suite ] && break
done

# ---------------------------------------------------------------- Démarrage
etape "6/7 Construction et démarrage (5 à 20 minutes la première fois)"
if [ -n "$(ms-ia ps -q --status running db 2>/dev/null)" ]; then
    copie=$SAUVEGARDES/base-$(date +%Y%m%d-%H%M%S).sql.gz
    # shellcheck disable=SC2016
    ms-ia exec -T db sh -c 'exec mysqldump --single-transaction --no-tablespaces -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE" 2>/dev/null' | gzip > "$copie" \
        || { rm -f "$copie"; erreur "La sauvegarde de la base a échoué, la mise à jour est arrêtée. Rien n'a changé."; }
    ok "Base sauvegardée dans $copie"
    # Seules les 7 dernières sauvegardes sont gardées.
    find "$SAUVEGARDES" -name 'base-*.sql.gz' | sort -r | tail -n +8 | xargs -r rm -f
fi
# L'un après l'autre : un serveur de 2 Go n'a pas la mémoire pour les deux à la fois.
ms-ia build --pull backend
ms-ia build --pull frontend
if ! ms-ia up -d --remove-orphans; then
    ms-ia ps -a || true
    ms-ia logs --tail 40 backend db || true
    erreur "Un service n'a pas démarré : lisez les messages ci-dessus."
fi
docker image prune -f >/dev/null
docker builder prune -f --filter until=168h >/dev/null 2>&1 || true

# ---------------------------------------------------------------- Contrôle
etape "7/7 Vérification du site en HTTPS"
pret=0
for _ in $(seq 1 36); do
    reponse=$(curl -fs -m 10 "https://$domaine/api/" 2>/dev/null || true)
    case "$reponse" in *CamerFlow*) pret=1; break ;; esac
    sleep 5
done
if [ "$pret" = 0 ]; then
    ms-ia ps -a
    ms-ia logs --tail 25 https
    erreur "L'application tourne, mais https://$domaine ne répond pas encore. Vérifiez les ports 80 et 443 du groupe de sécurité et le domaine, puis relancez le script."
fi
printf '\n\033[1;32mC'"'"'est en ligne : https://%s\033[0m\n\n' "$domaine"
printf 'Adresse de retour à ajouter chez Google (YouTube) et Facebook :\n  https://%s/auth/callback\n\n' "$domaine"
printf 'Mettre à jour après un envoi sur GitHub : bash %s\n' "$DOSSIER_SCRIPT/installer.sh"
printf 'Changer de domaine ou d'"'"'e-mails autorisés : bash %s --reconfigurer\n' "$DOSSIER_SCRIPT/installer.sh"
printf 'Voir l'"'"'état : ms-ia ps      Voir les messages : ms-ia logs --tail 100 backend\n'
