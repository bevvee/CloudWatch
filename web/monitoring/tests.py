from django.test import TestCase, override_settings
from django.contrib.auth.models import User,Group
from unittest.mock import patch
from .models import Reading,Incident,Notification,Event
@override_settings(DEVICE_KEY="test-key")
class DeviceTests(TestCase):
 @patch('monitoring.ntfy_service.requests.post')
 def test_public_ingestion_and_incident(self, post):
  post.return_value.raise_for_status.return_value=None
  group=Group.objects.create(name='TECHNICIAN')
  for i in range(3):User.objects.create_user(username=f'op{i}',password='test-pass-123').groups.add(group)
  self.assertEqual(self.client.post('/api/post',{'temp':12,'hum':55},content_type='application/json',HTTP_X_DEVICE_KEY='test-key').status_code,201)
  self.assertEqual(Incident.objects.count(),1)
  self.assertEqual(Notification.objects.count(),3)
  self.assertEqual(self.client.post('/api/post',{'temp':13,'hum':50},content_type='application/json',HTTP_X_DEVICE_KEY='test-key').status_code,201)
  self.assertEqual(Incident.objects.count(),1)
  self.assertEqual(Reading.objects.count(),2)
  # on_commit callbacks are deferred inside TestCase
  self.assertEqual(post.call_count,0)


 def test_invalid_payload_rejected(self):
  response=self.client.post('/api/post',{'temp':150,'hum':50},content_type='application/json',HTTP_X_DEVICE_KEY='test-key')
  self.assertEqual(response.status_code,400)
  self.assertEqual(Reading.objects.count(),0)
