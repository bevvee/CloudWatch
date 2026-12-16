
#include <ESP8266WiFi.h>
#include <PubSubClient.h>
#include <DHT.h>
#include <ArduinoJson.h>

const char* ssid = "Et@ehei";
const char* password = "eheio2023";

// MQTT configuration
const char* mqtt_server = "10.9.9.217";
const int mqtt_port = 1883;
const char* mqtt_user = "coldwatch";
const char* mqtt_password = "MohammedAmine12354";
const char* mqtt_topic = "coldwatch/telemetry";

DHT dht(12, DHT11);

WiFiClient wifi;
PubSubClient mqtt(wifi);

unsigned long last = 0;

void setup() {
  Serial.begin(115200);
  dht.begin();

  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, password);

  Serial.println("Connecting to WiFi...");

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.println("\nWiFi connected!");
  Serial.print("ESP8266 IP: ");
  Serial.println(WiFi.localIP());

  mqtt.setServer(mqtt_server, mqtt_port);
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("WiFi disconnected");
    WiFi.reconnect();
    delay(1000);
    return;
  }

  if (!mqtt.connected()) {
    Serial.println("Connecting to MQTT...");

    if (mqtt.connect(
        "coldwatch-fridge-01",
        mqtt_user,
        mqtt_password)) {
      Serial.println("MQTT connected!");
    } else {
      Serial.print("MQTT connection failed: ");
      Serial.println(mqtt.state());
      delay(3000);
      return;
    }
  }

  mqtt.loop();

  if (last == 0 || millis() - last >= 60000) {
    last = millis();

    float t = dht.readTemperature();
    float h = dht.readHumidity();

    if (isnan(t) || isnan(h)) {
      Serial.println("DHT11 reading failed!");
      return;
    }

    StaticJsonDocument<128> doc;
    doc["temp"] = t;
    doc["hum"] = h;

    char data[128];
    serializeJson(doc, data);

    if (mqtt.publish(mqtt_topic, data)) {
      Serial.print("Data sent: ");
      Serial.println(data);
    } else {
      Serial.println("Failed to publish data");
    }
  }
}
