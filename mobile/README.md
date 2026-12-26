# ColdWatch — mobile v1.1

Application Expo pour techniciens (interventions, commentaires, historique et alertes) et administrateurs (lecture seule). Les comptes sont ceux de Django.

## Mise en route
- L'URL HTTPS existante est automatiquement chargée depuis .env pour le développement; les profils EAS preview et production contiennent également la même URL.
- Projet Expo et identifiants natifs d'origine conservés.
- Installer les dépendances : npm ci
- TypeScript : npx tsc --noEmit
- Développement : npx expo start --clear
- Une nouvelle **compilation native** est nécessaire pour expo-notifications et expo-secure-store. Le projet signé doit disposer de la configuration APNs/FCM par l'équipe autorisée. Les alertes système distantes doivent être testées sur un téléphone réel avec une nouvelle version native.

## Fonctionnement
Connexion une seule fois, le token d'authentification est conservé dans SecureStore, pas le mot de passe. La session est vérifiée au lancement et lors du retour au premier plan. Une panne réseau conserve la session sauvegardée. Seule une déconnexion volontaire, une révocation du token ou la perte du rôle impose de se reconnecter. SecureStore ne persiste pas la session sur le web.

Pour les techniciens, accepter les permissions de notifications et de son. Le bandeau indique si le téléphone a été enregistré auprès de Django. Le serveur envoie une notification Expo avec le son alarm.wav pour chaque nouvel incident. Au premier plan, l'alarme répétée existante est conservée. Appuyer sur une notification ouvre le détail. Un compte ADMIN ne reçoit pas d'alertes push.

Le bouton Déconnexion révoque le token Django via le serveur, arrête les futures notifications, et efface le token local. La déconnexion en ligne est requise, et la révocation concerne les appareils partageant ce token. Fermer l'application ne déconnecte pas le technicien.

Une sonnerie système n'est pas garantie en l'absence de réseau, lorsque le téléphone coupe les notifications, en mode silence/Focus ou après certains arrêts forcés. L'alarme ne peut pas boucler indéfiniment quand l'application est arrêtée.

**Installer impérativement la mise à jour backend et démarrer le worker push sur Azure**, voir PUSH_DEPLOYMENT.md dans l'archive backend.
