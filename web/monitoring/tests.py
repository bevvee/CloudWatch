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

class AnalyticsTests(TestCase):
 def setUp(self):
  self.user=User.objects.create_user(username='viewer',password='test-pass-123')
  self.client.force_login(self.user)

 def test_analytics_filters_inclusive_date_range_and_optional_hours(self):
  from django.utils import timezone
  from datetime import datetime
  start=timezone.make_aware(datetime(2025,5,10,9,30))
  inside=Reading.objects.create(temp=4,hum=40)
  Reading.objects.filter(pk=inside.pk).update(created_at=start)
  outside=Reading.objects.create(temp=8,hum=50)
  Reading.objects.filter(pk=outside.pk).update(created_at=timezone.make_aware(datetime(2025,5,10,9,29)))

  response=self.client.get('/api/analytics',{'start_date':'2025-05-10','end_date':'2025-05-10','start_time':'09:30'})

  self.assertEqual(response.status_code,200)
  self.assertEqual([row['id'] for row in response.json()],[inside.pk])

 def test_analytics_rejects_invalid_date_range(self):
  response=self.client.get('/api/analytics',{'start_date':'2025-05-11','end_date':'2025-05-10'})

  self.assertEqual(response.status_code,400)

@override_settings(STORAGES={'staticfiles':{'BACKEND':'django.contrib.staticfiles.storage.StaticFilesStorage'}})
class ConfigurationAccessTests(TestCase):
 def test_superuser_can_open_configuration_read_only(self):
  user=User.objects.create_superuser(username='admin',password='test-pass-123')
  self.client.force_login(user)

  response=self.client.get('/configuration/')

  self.assertEqual(response.status_code,200)
  self.assertContains(response,'Consultation uniquement')
  self.assertNotContains(response,'name="min_temp"')

 def test_superuser_cannot_change_configuration(self):
  user=User.objects.create_superuser(username='admin',password='test-pass-123')
  self.client.force_login(user)

  response=self.client.post('/configuration/',{'min_temp':'1','max_temp':'9','stale_minutes':'60'})

  self.assertEqual(response.status_code,403)

 def test_manager_can_open_and_update_configuration(self):
  user=User.objects.create_user(username='manager',password='test-pass-123')
  group=Group.objects.create(name='MANAGER')
  user.groups.add(group)
  self.client.force_login(user)

  page=self.client.get('/configuration/')
  response=self.client.post('/configuration/',{'min_temp':'1','max_temp':'9','stale_minutes':'60'})

  self.assertEqual(page.status_code,200)
  self.assertContains(page,'name="min_temp"')
  self.assertEqual(response.status_code,302)
