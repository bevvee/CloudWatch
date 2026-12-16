import os,json,logging
import paho.mqtt.client as mqtt
from django.core.management.base import BaseCommand
from django.db import close_old_connections
from monitoring.serializers import ReadingSerializer
from monitoring.services import record_measurement
class Command(BaseCommand):
 def handle(self,*args,**kwargs):
  client=mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
  client.username_pw_set(os.environ['MQTT_USER'],os.environ['MQTT_PASSWORD'])
  if os.getenv('MQTT_TLS')=='1':client.tls_set()
  def connected(c,u,f,reason,p):
   if not reason.is_failure:c.subscribe('coldwatch/telemetry',qos=1)
  def message(c,u,msg):
   close_old_connections()
   try:
    serializer=ReadingSerializer(data=json.loads(msg.payload));serializer.is_valid(raise_exception=True);record_measurement(serializer.validated_data)
   except Exception:logging.exception('Measurement rejected')
   finally:close_old_connections()
  client.on_connect=connected;client.on_message=message
  client.connect(os.getenv('MQTT_HOST','mosquitto'),int(os.getenv('MQTT_PORT','1883')),60);client.loop_forever()
