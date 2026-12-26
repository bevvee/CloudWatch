# ColdWatch 1.1 — notifications en arrière-plan et session persistante

## Résultat

La notification est émise côté serveur au moment de la création d'un nouvel incident. Le téléphone peut être verrouillé, l'application en arrière-plan ou fermée : le système iOS/Android affiche la notification et joue le son natif si les permissions et les réglages du téléphone le permettent.

La notification n'est **pas** une boucle audio infinie : le son existant alarm.wav (environ 2 secondes) est utilisé comme son de notification. Au premier plan, l'application conserve aussi l'alarme sonore répétée et le bouton de coupure.

Le mot de passe n'est jamais conservé. Le token Django est conservé dans SecureStore (Keychain iOS / Keystore Android). À la relance, l'application vérifie la session via /api/me. Une erreur réseau ne détruit pas la session : un bouton de nouvelle tentative est affiché, sans demander de nouveau les identifiants. Pour recevoir les notifications, le technicien doit rester connecté à son compte ColdWatch, mais peut fermer complètement l'application.

La déconnexion volontaire nécessite le réseau afin de révoquer le token serveur et de supprimer les destinations push associées. Comme dans la version précédente, le token Django est partagé par les appareils du même compte : la déconnexion révoque toutes les sessions mobiles qui utilisent ce token. L'administrateur ne reçoit pas d'alertes push et conserve le mode lecture seule.

## 1. Mise à jour du backend sur Azure

Cette archive contient **uniquement les fichiers modifiés/ajoutés** à partir de la version web ColdWatch précédemment fournie. Elle n'inclut pas les fichiers .env, Docker Compose, Nginx, base de données ou certificats. Comparer les fichiers modifiés avec d'éventuels changements locaux avant de les écraser.

Extraire l'archive dans le dossier du projet Django (celui contenant manage.py et monitoring/). Si votre dépôt CloudWatch possède un sous-dossier web/ pour Django, copier les fichiers sous ce sous-dossier. Faire une sauvegarde de la base PostgreSQL et du dépôt avant le déploiement.

Le nouveau modèle est appliqué par la migration monitoring.0003_mobilepushdevice_mobilepushdelivery. Il ne modifie ni ne supprime les comptes/incidents existants.

Dans le dossier contenant compose.yaml/docker-compose.yml :

```bash
docker compose build web mqtt
docker compose up -d web
docker compose exec web python manage.py migrate
docker compose exec web python manage.py check
docker compose up -d mqtt
```

Ne pas lancer docker compose down -v. Vérifiez que DATABASE_URL est toujours configurée vers PostgreSQL.

### Démarrer le worker push

Le worker push est distinct du worker MQTT et lit la file PostgreSQL. Il doit tourner en continu. Il utilise les mêmes paramètres Django que le service web et ne publie aucun port supplémentaire.

Avec votre compose existant, démarrer une instance indépendante :

```bash
docker compose run -d --no-deps --name coldwatch-push-worker web python manage.py push_worker
docker update --restart unless-stopped coldwatch-push-worker
docker logs --tail=50 coldwatch-push-worker
```

Vérifier que le conteneur a l'état Up. Ne démarrer qu'un seul worker push. Si l'image web est reconstruite lors d'une prochaine mise à jour, arrêter et supprimer uniquement ce conteneur push dédié, puis le recréer avec la même commande :

```bash
docker rm -f coldwatch-push-worker
docker compose run -d --no-deps --name coldwatch-push-worker web python manage.py push_worker
docker update --restart unless-stopped coldwatch-push-worker
```

Pour intégrer définitivement le worker à Docker Compose, ajouter un service avec le même build/image, environnement Django, volumes et réseau que web, sans ports publiés, avec la commande python manage.py push_worker et restart: unless-stopped. Le compose exact de votre VM n'a pas été fourni, donc cette archive ne le remplace pas.

Le worker envoie uniquement des connexions HTTPS sortantes à exp.host (Expo Push Service). Aucun nouveau port entrant n'est nécessaire. Si le projet Expo utilise la sécurité renforcée du service push, l'administrateur de ce projet doit fournir le jeton d'accès serveur EXPO_ACCESS_TOKEN dans l'environnement du worker (pas dans Expo mobile et pas dans EXPO_PUBLIC_). Laisser vide si cette sécurité renforcée n'est pas configurée. Le token de session Django, les tokens push et les données d'incident ne sont pas affichés dans les logs.

### Observer l'état des envois (sans afficher les jetons)

```bash
docker compose exec web python manage.py shell -c "from monitoring.models import MobilePushDevice, MobilePushDelivery; from django.db.models import Count; print('Registered devices:', MobilePushDevice.objects.count()); print(list(MobilePushDelivery.objects.values('status').annotate(total=Count('id'))))"
```

- pending : mise en file / nouvelle tentative
- ticket : requête d'envoi acceptée par Expo, reçu en attente
- accepted : réception du reçu positif côté fournisseur (pas une preuve que l'utilisateur a vu ou entendu l'alerte)
- failed : échec final après rejet ou nouvelles tentatives
- skipped : incident résolu/acquitté, notification lue, trop ancienne ou compte non technicien

Le worker vérifie les reçus après environ 15 minutes. Les notifications sont expirées après 1 heure pour éviter d'envoyer une ancienne alerte. Les incidents et notifications Django restent consultables. Un appareil signalé DeviceNotRegistered est retiré de la file. En cas d'échec réseau temporaire, les envois sont réessayés; une requête perdue après réception par Expo peut exceptionnellement causer un doublon.

## 2. Application mobile

L'archive mobile conserve votre identifiant de projet Expo, bundleIdentifier et propriétaire d'origine ainsi que le domaine HTTPS https://coldwatch.jsmf2026.com.

Le .env contient uniquement l'URL publique. Les profils preview et production contiennent également cette URL. Installer les dépendances :
 
```powershell
npm ci
npx tsc --noEmit
```

Le plugin expo-notifications et expo-secure-store modifient le natif. Une nouvelle compilation native est nécessaire : une mise à jour Metro/OTA seule ne suffit pas. L'équipe autorisée du projet Apple/Android doit disposer de la configuration APNs/FCM et des profils de signature avec notifications push. Une fois cela en place, faire produire une nouvelle release native avec le profil preview ou production du projet existant.

Installer la nouvelle version sur un téléphone réel, ouvrir ColdWatch et se connecter une fois avec un compte TECHNICIAN. Accepter les notifications et les sons. Le bandeau doit indiquer « Appareil enregistré pour les notifications en arrière-plan ». L'enregistrement ne signifie pas encore que le service de push a validé la distribution : effectuer le test ci-dessous.

## 3. Tester sans modifier les vrais seuils ni fabriquer de fausses mesures en production

Sur un environnement de test avec des comptes et mesures de test :
1. Se connecter avec un compte TECHNICIAN et autoriser les notifications sonores.
2. Fermer l'application et la rouvrir : le compte doit être restauré sans saisir le mot de passe.
3. Laisser l'application fermée/verrouiller le téléphone.
4. Créer un nouvel incident à partir d'une mesure de test hors seuil; vérifier la notification sonore. Le modèle ColdWatch crée un seul incident pendant une excursion active, donc un nouvel incident n'est pas créé si un incident ouvert/acquitté existe déjà.
5. Appuyer sur la notification pour ouvrir le détail de l'incident.
6. Acquitter, commenter ou clôturer depuis le mobile; vérifier les données sur le web.
7. Se déconnecter en ligne : le serveur révoque le token et retire les destinations push de ce compte.
8. Vérifier avec un compte ADMIN que seuls la lecture et les commentaires historiques sont disponibles.

Ne pas provoquer une fausse mesure sur une enceinte surveillée en production simplement pour tester les alarmes.

## Limites importantes

- Une notification sonore nécessite une connexion réseau du téléphone, les permissions système et des identifiants push valides. Les notifications peuvent être retardées ou perdues, particulièrement après un arrêt forcé par le système; mode silencieux, Focus/Ne pas déranger, restrictions de batterie ou réglages utilisateur peuvent empêcher le son.
- Sans Internet, aucune alerte distante ne peut arriver immédiatement. Expo peut conserver l'alerte jusqu'à son expiration et l'envoyer après reconnexion, sans garantie de livraison.
- Une notification standard ne contourne pas le mode silencieux d'iOS ni les restrictions de l'appareil; pas de notification « critical alert » avec entitlement spécial. L'application ne joue pas une boucle infinie lorsqu'elle est arrêtée. Un système de surveillance critique doit prévoir un mécanisme d'alerte et d'escalade indépendant.
- Une alerte déjà acceptée par le service push avant déconnexion/clôture peut encore apparaître; sa charge utile ne contient aucune mesure, nom utilisateur ou secret. Ouvrir l'incident nécessite une session Django valide.
- Les tests backend utilisent des envois Expo simulés. La vérification TypeScript et l'export des bundles iOS/Android ne constituent pas un test APNs/FCM réel. Tester sur un téléphone réel après le déploiement.

Documentation : https://docs.expo.dev/push-notifications/push-notifications-setup/ et https://docs.expo.dev/push-notifications/sending-notifications/.
