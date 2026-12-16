# ColdWatch development upgrade

This is a source-code development build, not a production release. Existing data and credentials are excluded. The existing single-enclosure schema is retained.

## Start on Windows PowerShell

1. Copy `.env.example` to `.env` (`Copy-Item .env.example .env`). Replace all placeholder secrets with unique values; use URL-safe DB password. Add your computer LAN IP to ALLOWED_HOSTS.
2. Run `docker compose up --build -d`.
3. Run `docker compose exec web python manage.py createsuperuser`. This account is the account-creation/read-only supervisor in the ColdWatch UI. Visit http://localhost:8000/accounts/ to create MANAGER and TECHNICIAN users.
4. Visit http://localhost:8000. Manager can configure thresholds; technician can acknowledge with a message and resolve incidents. Existing web and mobile share the database.
5. In `mobile`, run `npm ci` and `npx expo start`. Open monitoring and incidents; enter your computer LAN IP and port 8000. Use the technician credentials. Existing foreground ntfy alarm screen remains available. For local ntfy on a phone, expose its port only on a trusted LAN and configure the matching topic; default binding is localhost only.
6. Install ESP8266 board support, PubSubClient, DHT and ArduinoJson libraries. Edit placeholders in the sketch and flash it. MQTT is authenticated but plaintext in this development configuration. Do not expose port 1883 or HTTP publicly.

## Scope and limitations
- Web graph polls every 15 seconds with 1h/24h/7d filters; mobile has a basic temperature bar preview and latest humidity value. Not WebSockets.
- Technician mobile acknowledgment, comments and resolution use token-authenticated API. No manager assignment or validation workflow yet. All technicians can see all incidents in the current single-enclosure model.
- Existing ntfy foreground listener is retained; background push, private ntfy ACLs, retry/escalation and TLS need implementation before deployment. No delivery guarantees.
- Docker Compose includes Django, PostgreSQL, MQTT worker, Mosquitto and ntfy. No cloud resources are created. Azure/AWS deployment requires HTTPS, MQTT TLS, private network, backups, device-specific credentials and production configuration. ESP publishes QoS 0.
- Python syntax compilation passed; Django dependencies, Docker, Expo and hardware were not available for end-to-end tests. Original tests require adaptation to authenticated ingestion and new roles. Do not use this build as the sole refrigeration safety alarm.
