# ColdWatch — intégration mobile Android / iOS

## Ce qui change

- L'application Expo ne demande plus d'URL, de topic ou de token ntfy. Le serveur Django est défini dans le fichier .env de l'application à la compilation.
- Les valeurs NTFY_SERVER et NTFY_TOPIC restent dans l'environnement du **serveur**. Le service ntfy peut rester sur le réseau Docker (127.0.0.1:8080 côté hôte). Il n'est pas nécessaire d'ouvrir le port 8080.
- Chaque incident créé par le worker produit déjà des notifications dans PostgreSQL. L'application interroge ces notifications et les incidents via l'API Django authentifiée toutes les 5 secondes en premier plan. Cela remplace le flux SSE direct ntfy non authentifié. L'envoi ntfy existant du serveur est conservé pour les autres clients.
- Le technicien reçoit une alarme sonore/vibration pour ses notifications non lues associées à des incidents ouverts, peut couper l'alarme (marquer les notifications comme vues), acquitter avec message, publier des commentaires et clôturer. Comme sur le web, la clôture est possible depuis les états ouvert et acquitté, sans message obligatoire.
- L'administrateur consulte les incidents, les commentaires, les mesures de l'incident et le journal des actions. Il ne reçoit pas d'alarme mobile et ne peut effectuer aucune intervention.
- Django utilise les mêmes comptes et groupes que le web. Le rôle ADMIN (ou superuser) est prioritaire sur TECHNICIAN. Aucun autre groupe n'est admis dans l'application.
- L'utilisateur saisit uniquement son nom et mot de passe. Un token Django généré automatiquement authentifie l'API et reste en mémoire dans l'application. La fermeture complète impose une nouvelle connexion. La déconnexion en ligne révoque le token DRF (partagé par les appareils utilisant le même compte). En cas de panne réseau, la session locale est quand même supprimée, mais la révocation serveur ne peut pas être garantie.

## 1. Mettre à jour le backend sur Azure

Ces sources remplacent le contenu du dossier **web** de votre projet, ou du contexte de build du service Django selon votre compose actuel. Les archives ne contiennent pas de base de données SQLite ni de secrets. Gardez votre fichier .env, votre docker-compose.yml/compose.yaml et vos volumes PostgreSQL existants. Faites une sauvegarde de la base avant toute mise à jour. Ne lancez pas `docker compose down -v`.

Dans le compose existant, conserver au minimum ces variables pour les services qui publient les alertes (notamment le worker MQTT) :

```dotenv
NTFY_SERVER=http://ntfy
NTFY_TOPIC=coldwatch-alert
NTFY_TOKEN=
```

Depuis le dossier CloudWatch sur votre VM :

```bash
docker compose config --services
docker compose up -d --build web mqtt
docker compose exec web python manage.py migrate
docker compose exec web python manage.py check
docker compose logs --tail=80 web mqtt
```

Les services peuvent avoir des noms différents : utilisez ceux renvoyés par la première commande. Aucune nouvelle migration monitoring n'est nécessaire, mais les migrations DRF authtoken existantes doivent être à jour.

## 2. HTTPS pour Android/iOS

L'application exige une URL HTTPS avec certificat valide. Ne transmettez pas de mot de passe à l'adresse HTTP publique de la VM. Utilisez le domaine public de votre choix (exemple fictif : coldwatch.example.com) associé à l'IP publique **actuelle** de la VM, puis installez/activez HTTPS sur votre reverse proxy. Si vous avez déjà un HTTPS fonctionnel pour le web, réutilisez cette URL directement.

Exemple de configuration de proxy Nginx pour le domaine (à intégrer à votre configuration HTTPS existante) :

```nginx
location / {
    proxy_pass http://127.0.0.1:8000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

Une fois le DNS, le certificat et le proxy configurés :

- Ajouter votre domaine réel à ALLOWED_HOSTS et son origine https:// à CSRF_TRUSTED_ORIGINS dans l'environnement Django.
- Mettre DEBUG=False et garder SECRET_KEY forte et non publique.
- Mettre TRUST_HTTPS_PROXY=True uniquement lorsque Nginx écrase X-Forwarded-Proto et est le seul accès public à Django.
- Autoriser le port TCP 443 dans le NSG Azure, éventuellement TCP 80 pour redirection et validation de certificat. Restreindre l'accès public direct au port 8000. Ne pas ouvrir 8080.
- Recréer les conteneurs après modification d'environnement si nécessaire.
- Vérifier le site depuis le téléphone en HTTPS avant de tester les identifiants.

## 3. Application mobile

Dans le dossier mobile fourni :

```powershell
Copy-Item .env.example .env
# Remplacer le domaine exemple dans .env par votre domaine HTTPS réel
npm ci
npx tsc --noEmit
npx expo start --clear
```

Pour créer un nouveau bundle après une modification de .env, relancer le serveur Expo ou reconstruire l'application. EXPO_PUBLIC_API_URL est une URL non secrète ; n'y mettez aucun identifiant ni jeton.

## 4. Vérification fonctionnelle

1. Créer/utiliser un compte TECHNICIAN et un ADMIN via le web.
2. Se connecter avec le technicien dans l'application. Aucun champ URL / topic / token n'est affiché.
3. Utiliser un incident ouvert existant : acquitter avec un message, puis publier une observation, puis clôturer.
4. Consulter l'incident dans le web et avec le compte ADMIN sur le mobile ; les commentaires, dates, états et acteurs doivent correspondre.
5. Observer l'alarme lors de la création d'un nouvel incident et vérifier que Couper le son marque la notification vue sans clôturer l'incident.
6. Se déconnecter et vérifier que l'API n'est plus utilisable avec le token révoqué.

Pour le développement : `python manage.py test` dans web ; `npx tsc --noEmit` dans mobile.

## Limites

- Alarmes uniquement lorsque l'application est active (pas de notification système fiable lorsque l'application est fermée, écran verrouillé ou en arrière-plan). Pour ce besoin, prévoir ultérieurement Expo Push Notifications/FCM/APNs avec une stratégie de livraison et d'escalade côté serveur.
- L'application consulte les 100 derniers incidents et les 100 dernières notifications du compte ; les commentaires et événements sont consultés dans le détail de chaque incident. L'historique technicien affiche les 100 dernières mesures de la période choisie. Le contenu se synchronise avec le web et la même base.
- Il faut tester le son, la vibration et le parcours complet sur un appareil réel avec le serveur Azure ; les tests locaux ne simulent pas un téléphone ni la VM.
