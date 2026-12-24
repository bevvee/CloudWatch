# ColdWatch — Surveillance frigorifique IoT

ColdWatch collecte la température et l’humidité d’une enceinte frigorifique. Le tableau de bord Django et l’application mobile Expo permettent de consulter les mesures et de suivre les incidents.

## Démarrage avec Docker Compose

Installez Docker Desktop avec Docker Compose v2 et démarrez Docker. Exécutez les commandes PowerShell depuis la racine du dépôt, à côté de `docker-compose.yml`.

### 1. Préparer la configuration

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

Utilisez le fichier `.env` de la racine. Remplacez les secrets d’exemple avant le premier démarrage et gardez ce fichier privé.

| Variable | Configuration locale |
| --- | --- |
| `DB_PASSWORD` | Mot de passe PostgreSQL. Utilisez une valeur aléatoire alphanumérique longue, car Compose l’insère directement dans `DATABASE_URL`. |
| `SECRET_KEY` | Secret aléatoire propre à Django. |
| `DEVICE_KEY` | Clé distincte pour les mesures envoyées par HTTP. |
| `DEBUG`, `ALLOWED_HOSTS` | Gardez `DEBUG=True` pour le développement uniquement. Conservez `localhost,127.0.0.1` et ajoutez l’IP locale du PC pour un téléphone. |
| `MQTT_USER`, `MQTT_PASSWORD` | Identifiants partagés par Mosquitto, le consommateur MQTT et l’ESP8266. Choisissez un mot de passe distinct. |
| `MQTT_HOST` | Gardez `mosquitto` pour la communication entre conteneurs. |
| `NTFY_SERVER`, `NTFY_TOPIC` | Gardez `http://ntfy` et choisissez le sujet des alertes. |

### 2. Lancer les services

```powershell
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose logs --tail 50 web mqtt
```

Le service `web` attend que PostgreSQL soit prêt, applique les migrations puis lance Gunicorn. Attendez que Gunicorn écoute sur le port 8000 avant de créer le premier compte.

### 3. Créer le premier administrateur

```powershell
docker compose exec web python manage.py createsuperuser
```

Connectez-vous au [tableau de bord](http://localhost:8000/). Gérez les utilisateurs dans [Comptes](http://localhost:8000/accounts/) et réglez les seuils dans [Configuration](http://localhost:8000/configuration/).

Les administrateurs (superutilisateurs Django ou membres de `ADMIN`) gèrent les comptes et les seuils. Les administrateurs et techniciens (`TECHNICIAN`) actifs reçoivent les notifications internes. La commande historique `setup_operators` crée un groupe `Operateurs` qui ne reçoit pas ces notifications.

## Architecture

| Service Compose | Rôle | Accès depuis le PC |
| --- | --- | --- |
| `web` | Django, Django REST Framework, templates et Gunicorn | http://localhost:8000 |
| `db` | PostgreSQL 16, données persistantes dans le volume `db` | Réseau Docker uniquement |
| `mosquitto` | Courtier MQTT avec authentification, configuré dans `docker/mosquitto.conf` | TCP 1883 |
| `mqtt` | Commande Django `mqtt_worker` abonnée à `coldwatch/telemetry` | Aucun port publié |
| `ntfy` | Diffusion des alertes de température | http://127.0.0.1:8080 sur le PC uniquement |

Les services `web` et `mqtt` utilisent le même code dans `web/`. Les mesures HTTP et MQTT passent par le même traitement dans `web/monitoring/services.py`. Une température hors seuil ouvre un incident et déclenche les notifications internes et une alerte ntfy. Les excursions suivantes alimentent le journal de l’incident jusqu’à sa clôture manuelle.

Pour suivre les alertes sur le PC, ouvrez [ntfy](http://127.0.0.1:8080/) et abonnez-vous au sujet défini dans `NTFY_TOPIC`.

## Envoyer une mesure

### Depuis PowerShell

Saisissez la valeur de `DEVICE_KEY` à l’invite. Ce test enregistre une vraie mesure dans la base du projet et peut déclencher une alerte selon les seuils.

```powershell
$deviceKey = Read-Host 'DEVICE_KEY'
Invoke-RestMethod -Uri 'http://localhost:8000/api/post' -Method Post -Headers @{ 'X-Device-Key' = $deviceKey } -ContentType 'application/json' -Body '{"temp":4.5,"hum":60}'
```

Une requête valide renvoie HTTP 201 et la mesure créée. Vérifiez sa présence dans [Historique](http://localhost:8000/history/).

### Depuis l’ESP8266

Dans `esp8266/esp8266.ino`, configurez le Wi-Fi, l’adresse IP locale du PC qui héberge Docker, le port `1883` et les identifiants MQTT du fichier `.env`. Téléversez le programme sur la carte. Elle publie le même JSON sur `coldwatch/telemetry`. Le nom `mosquitto` est interne à Docker.

Pour diagnostiquer la réception, lancez `docker compose logs -f mosquitto mqtt`. Appuyez sur Ctrl+C pour quitter les journaux.

## Application mobile et API

L’application Expo dans `mobile/` se lance séparément avec Node.js et npm. Depuis la racine du dépôt, exécutez les commandes suivantes dans un autre terminal.

```powershell
Set-Location mobile
npm ci
npx expo start
```

Sur un téléphone connecté au même réseau, indiquez l’URL du PC, par exemple `http://192.168.1.20:8000`. Ajoutez cette IP sans protocole ni port à `ALLOWED_HOSTS`, puis relancez `docker compose up -d` depuis la racine.

| Méthode et chemin | Fonction |
| --- | --- |
| `POST /api/login` | Envoyer `username` et `password` pour obtenir un jeton mobile |
| `POST /api/post` | Enregistrer une mesure avec l’en-tête `X-Device-Key` |
| `GET /api/data` | Consulter les mesures |
| `GET /api/analytics` | Consulter les statistiques |
| `GET /api/incidents` | Lister les incidents |
| `POST /api/incidents/<id>/action` | Agir sur un incident depuis le mobile |
| `GET /api/notifications` | Consulter les notifications du compte |

Réservez cette configuration à un réseau de confiance. Les ports 8000 et 1883 sont publiés sans TLS. Ne les exposez pas directement à Internet.

## Maintenance et tests

Exécutez ces commandes depuis la racine, selon le besoin.

| Opération | Commande |
| --- | --- |
| Vérifier la configuration Django | `docker compose exec web python manage.py check` |
| Exécuter les tests Django | `docker compose exec web python manage.py test` |
| Suivre les journaux | `docker compose logs -f web mqtt mosquitto ntfy` |
| Appliquer une modification du code de `web/` | `docker compose up -d --build` |
| Appliquer les changements du fichier `.env` | `docker compose up -d` |
| Arrêter et retirer les conteneurs en conservant la base | `docker compose down` |
| Relancer les services | `docker compose up -d` |

Le code est copié dans les images à la construction. Après une modification Python ou HTML, reconstruisez les images avant de lancer les tests.

**Données PostgreSQL** — Modifier `DB_PASSWORD` dans `.env` ne change pas le mot de passe d’une base déjà initialisée. Synchronisez le mot de passe du rôle PostgreSQL avec celui de la configuration. L’option `-v` de `docker compose down` supprime le volume et ses données.
