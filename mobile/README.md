# ColdWatch Mobile — Expo

Application de suivi des incidents pour les techniciens et administrateurs en lecture seule.

## Configuration

```powershell
Copy-Item .env.example .env
```

Modifier le fichier .env :

```dotenv
EXPO_PUBLIC_API_URL=http://172.189.56.50:8000/
```

Utiliser le domaine HTTPS réel du site Django. Aucun paramètre serveur, topic ntfy ou token à saisir dans l'application. Le backend lit NTFY_SERVER et NTFY_TOPIC dans son propre environnement. La réception des alertes mobiles passe par les notifications Django authentifiées, pas par un topic ntfy public.

```bash
npm ci
npx tsc --noEmit
npx expo start --clear
```

Installer/lancer avec une version Expo compatible avec le SDK du projet. Après une modification de .env, redémarrer Metro ou reconstruire le bundle.

## Comptes et permissions

- TECHNICIAN : incidents, commentaires, journal, acquittement avec message, clôture, historique, alarme.
- ADMIN / superuser : incidents, commentaires et journal uniquement, en lecture seule.
- Les identifiants sont ceux du web ; le token d'authentification est généré automatiquement et conservé en mémoire uniquement (reconnexion à chaque relance complète).
- Déconnexion : effacement local et révocation du token serveur quand le réseau est disponible.

## Alarmes

Le mobile interroge les incidents et les notifications de l'utilisateur toutes les 5 secondes tant qu'il reste en premier plan. L'alarme ne se déclenche que pour les notifications non lues d'incidents ouverts. Couper le son marque les notifications vues. Une déconnexion ou un passage en arrière-plan arrête le son.

Pas de garantie de réception si l'application est fermée ou en arrière-plan. Un service de push natif serait nécessaire pour ces cas.

La procédure de déploiement Azure est dans MOBILE_DEPLOYMENT.md de l'archive web.
