
#include <ESP8266WiFi.h>
#include <PubSubClient.h>
#include <DHT.h>
#include <ArduinoJson.h>

const char* ssid = "wifi";
const char* password = "K@r@Te_1965";

// MQTT configuration
const char* mqtt_server = "192.168.1.33";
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

  Serial.println();
  Serial.println("Connecting to WiFi...");

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.println("\nWiFi connected!");

  Serial.print("ESP8266 IP: ");
  Serial.println(WiFi.localIP());

  Serial.print("Gateway: ");
  Serial.println(WiFi.gatewayIP());

  Serial.print("Subnet mask: ");
  Serial.println(WiFi.subnetMask());

  Serial.print("WiFi signal: ");
  Serial.println(WiFi.RSSI());

  Serial.print("MQTT server: ");
  Serial.println(mqtt_server);

  // Test TCP connectivity
  WiFiClient testClient;

  Serial.println("Testing TCP connection...");

  if (testClient.connect(mqtt_server, mqtt_port)) {
    Serial.println("TCP connection successful!");
    testClient.stop();
  } else {
    Serial.println("TCP connection failed!");
  }

  mqtt.setServer(mqtt_server, mqtt_port);
  mqtt.setKeepAlive(60);
  mqtt.setSocketTimeout(5);
}

void loop() {

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("WiFi disconnected!");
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

  if (last == 0 || millis() - last >= 6000000) {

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

    Serial.print("Temperature: ");
    Serial.println(t);

    Serial.print("Humidity: ");
    Serial.println(h);

    if (mqtt.publish(mqtt_topic, data)) {
      Serial.print("Data sent: ");
      Serial.println(data);
    } else {
      Serial.println("Failed to publish data");
    }
  }
}