# ColdWatch ntfy Mobile — Expo SDK 58

This is the mobile-only foreground alarm prototype. No Firebase required.

## Install

```bash
npm install
npx expo install --fix
npx expo start --clear
```

If npm reports peer dependency conflicts, remove `node_modules` and `package-lock.json`, then run `npm install` and `npx expo install --fix` again. The wildcard versions are intentionally resolved by npm, then normalized to the SDK 58 compatibility matrix by `expo install --fix`.

Enter your ntfy server URL and topic and select START MONITORING. Publish a test event using `curl -d "Critical temperature" https://ntfy.sh/YOUR_TOPIC`. The TEST ALARM button tests sound without a server.

## Limits

The SSE listener requires the app to remain active. iOS/Android do not guarantee background/terminated delivery. Alarm volume follows system audio controls. For reliable wake-up alerts, implement native/platform push delivery and server-side escalation.

Do not use a public, guessable ntfy topic for sensitive alerts. Use an authenticated self-hosted server in production.
