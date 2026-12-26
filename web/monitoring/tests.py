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
 def test_technician_read_only(self):
  user=User.objects.create_user(username='tech')
  user.groups.add(Group.objects.create(name='TECHNICIAN'))
  self.client.force_login(user)
  self.assertContains(self.client.get('/configuration/'),'Consultation uniquement')
  self.assertEqual(self.client.post('/configuration/',{}).status_code,403)
  self.assertEqual(self.client.get('/accounts/').status_code,403)

 def test_admin_access_and_alerts(self):
  from .services import record_measurement
  admin=User.objects.create_user(username='admin')
  admin.groups.add(Group.objects.create(name='ADMIN'))
  root=User.objects.create_superuser(username='root',password='test-pass-123')
  for user in (admin,root):
   self.client.force_login(user)
   self.assertContains(self.client.get('/accounts/'),'value="ADMIN"')
   self.assertContains(self.client.get('/configuration/'),'name="min_temp"')
   response=self.client.post('/configuration/',{'min_temp':'1','max_temp':'9','stale_minutes':'60'})
   self.assertEqual(response.status_code,302)
  record_measurement({'temp':12,'hum':55})
  self.assertCountEqual(Notification.objects.values_list('user_id',flat=True),[admin.pk,root.pk])

 def test_merge_existing_roles(self):
  from importlib import import_module
  from django.apps import apps
  from django.db import connection
  from types import SimpleNamespace
  old=Group.objects.create(name='MANAGER')
  admin=Group.objects.create(name='ADMIN')
  user=User.objects.create_user(username='legacy')
  user.groups.add(old)
  migration=import_module('monitoring.migrations.0002_merge_manager_into_admin')
  migration.merge_roles(apps,SimpleNamespace(connection=connection))
  self.assertFalse(Group.objects.filter(name='MANAGER').exists())
  self.assertTrue(user.groups.filter(pk=admin.pk).exists())

 def test_create_admin_and_reject_old_role(self):
  user=User.objects.create_user(username='creator')
  user.groups.add(Group.objects.create(name='ADMIN'))
  self.client.force_login(user)
  data={'username':'newuser','password1':'Example!833tPQ','password2':'Example!833tPQ'}
  self.assertEqual(self.client.post('/accounts/',dict(data,role='MANAGER')).status_code,200)
  self.assertFalse(User.objects.filter(username='newuser').exists())
  self.assertEqual(self.client.post('/accounts/',dict(data,role='ADMIN')).status_code,302)
  self.assertTrue(User.objects.filter(username='newuser',groups__name='ADMIN',is_superuser=False).exists())


@override_settings(STORAGES={'staticfiles':{'BACKEND':'django.contrib.staticfiles.storage.StaticFilesStorage'}})
class MobileWorkflowTests(TestCase):
    def setUp(self):
        from rest_framework.test import APIClient
        self.api = APIClient()
        self.tech_group = Group.objects.create(name="TECHNICIAN")
        self.admin_group = Group.objects.create(name="ADMIN")
        self.tech = User.objects.create_user("tech", password="strong-test-password")
        self.tech.groups.add(self.tech_group)
        self.admin = User.objects.create_user("admin", password="strong-test-password")
        self.admin.groups.add(self.admin_group)
        self.dual = User.objects.create_user("dual", password="strong-test-password")
        self.dual.groups.add(self.tech_group, self.admin_group)
        self.no_role = User.objects.create_user("viewer", password="strong-test-password")
        reading = Reading.objects.create(temp=12, hum=55)
        self.incident = Incident.objects.create(title="Excursion", reading=reading)
        self.detail = f"/api/incidents/{self.incident.pk}"
        self.action = self.detail + "/action"

    def authenticate_as(self, user, role):
        self.api.credentials()
        r = self.api.post("/api/login", {"username": user.username, "password": "strong-test-password"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["role"], role)
        self.assertEqual(r.data["username"], user.username)
        self.api.credentials(HTTP_AUTHORIZATION="Token " + r.data["token"])
        return r.data["token"]

    def test_login_required_and_role_restrictions(self):
        self.assertEqual(self.api.get("/api/incidents").status_code, 401)
        self.assertEqual(self.api.get(self.detail).status_code, 401)
        self.assertEqual(self.api.post("/api/login", {"username":"viewer","password":"strong-test-password"},format="json").status_code, 403)
        self.assertEqual(self.api.post("/api/login", {"username":"tech","password":"wrong"},format="json").status_code, 401)
        self.assertEqual(self.api.post("/api/login", {"username":{},"password":"wrong"},format="json").status_code, 400)

    def test_technician_state_and_web_comments_visible_to_admin(self):
        self.authenticate_as(self.tech, "technician")
        self.assertEqual(self.api.get("/api/incidents").data[0]["measurement"]["temp"], 12)
        self.assertEqual(self.api.post(self.action, {"action":"acknowledge","text":"  "}, format="json").status_code, 400)
        self.assertEqual(self.api.post(self.action, {"action":"acknowledge","text":"Je vérifie."}, format="json").status_code, 200)
        self.assertEqual(self.api.post(self.action, {"action":"acknowledge","text":"Duplicate"}, format="json").status_code, 409)
        self.client.force_login(self.tech)
        self.assertEqual(self.client.post(f"/incidents/{self.incident.pk}/comment/", {"text":"Vérifié depuis le web"}).status_code, 302)
        self.assertEqual(self.api.post(self.action, {"action":"comment","text":"Observation mobile"}, format="json").status_code, 200)
        self.assertEqual(self.api.post(self.action, {"action":"resolve"}, format="json").status_code, 200)
        self.assertEqual(self.api.post(self.action, {"action":"resolve"}, format="json").status_code, 409)
        self.authenticate_as(self.admin, "admin")
        data = self.api.get(self.detail).data
        self.assertEqual(data["status"], "resolved")
        self.assertEqual(data["acknowledged_by"], "tech")
        self.assertEqual(data["resolved_by"], "tech")
        self.assertEqual([c["text"] for c in data["comments"]], ["Je vérifie.", "Vérifié depuis le web", "Observation mobile"])
        self.assertEqual([e["action"] for e in data["events"]], ["acknowledged", "comment", "comment", "resolved"])
        self.assertEqual(self.api.post(self.action, {"action":"comment","text":"No"}, format="json").status_code, 403)
        self.assertEqual(self.api.get("/api/analytics").status_code, 403)
        self.assertEqual(self.api.get("/api/data").status_code, 403)
        self.assertEqual(self.api.get("/api/notifications").status_code, 403)

    def test_open_incident_can_be_closed_like_web(self):
        self.authenticate_as(self.tech, "technician")
        self.assertEqual(self.api.post(self.action, {"action":"resolve"}, format="json").status_code, 200)
        self.incident.refresh_from_db()
        self.assertEqual(self.incident.status, Incident.RESOLVED)

    def test_admin_precedence_and_ownership(self):
        self.authenticate_as(self.dual, "admin")
        self.assertEqual(self.api.post(self.action, {"action":"resolve"}, format="json").status_code, 403)
        self.client.force_login(self.dual)
        self.assertEqual(self.client.post(f"/incidents/{self.incident.pk}/resolve/").status_code, 403)
        self.authenticate_as(self.tech, "technician")
        own = Notification.objects.create(user=self.tech, incident=self.incident)
        other = Notification.objects.create(user=self.admin, incident=self.incident)
        self.assertEqual([n["id"] for n in self.api.get("/api/notifications").data], [own.pk])
        self.assertEqual(self.api.post(f"/api/notifications/{other.pk}/seen", {}, format="json").status_code, 404)
        self.assertEqual(self.api.post(f"/api/notifications/{own.pk}/seen", {}, format="json").status_code, 200)
        own.refresh_from_db()
        self.assertTrue(own.seen)

    def test_logout_invalidates_api_token(self):
        self.authenticate_as(self.tech, "technician")
        self.assertEqual(self.api.post("/api/logout", {}, format="json").status_code, 204)
        self.assertEqual(self.api.get("/api/incidents").status_code, 401)


class MobilePushTests(TestCase):
    def setUp(self):
        import uuid
        from rest_framework.test import APIClient
        from rest_framework.authtoken.models import Token
        self.api = APIClient()
        tech = Group.objects.create(name='TECHNICIAN')
        admin = Group.objects.create(name='ADMIN')
        self.tech = User.objects.create_user('pushtech', password='testing-password')
        self.tech.groups.add(tech)
        self.admin = User.objects.create_user('pushadmin', password='testing-password')
        self.admin.groups.add(admin)
        self.tech_token = Token.objects.create(user=self.tech)
        self.admin_token = Token.objects.create(user=self.admin)
        self.installation = str(uuid.uuid4())
        self.push_token = 'ExponentPushToken[example_TechDevice123]'
        self.payload = {'installation_id': self.installation, 'push_token': self.push_token}
        self.authenticate(self.tech_token)

    def authenticate(self, token):
        self.api.credentials(HTTP_AUTHORIZATION='Token ' + token.key)

    def register(self):
        return self.api.post('/api/mobile/push-device', self.payload, format='json')

    def create_incident(self):
        from .services import record_measurement
        record_measurement({'temp': 12, 'hum': 60})
        return Incident.objects.first()

    def test_saved_session_profile_and_registration(self):
        from .models import MobilePushDevice
        self.assertEqual(self.api.get('/api/me').data['role'], 'technician')
        self.assertEqual(self.register().status_code, 201)
        self.assertEqual(self.register().status_code, 200)
        self.assertEqual(MobilePushDevice.objects.count(), 1)
        self.assertEqual(self.api.post('/api/mobile/push-device', {'push_token':'bad'}, format='json').status_code, 400)
        self.authenticate(self.admin_token)
        self.assertEqual(self.api.get('/api/me').data['role'], 'admin')
        self.assertEqual(self.register().status_code, 403)
        self.api.credentials()
        self.assertEqual(self.api.get('/api/me').status_code, 401)

    def test_only_technician_has_push_queue_and_normal_measurement_sends_none(self):
        from .models import MobilePushDelivery, MobilePushDevice
        from .services import record_measurement
        import uuid
        self.register()
        # Simulate previously registered device whose user has since become admin.
        MobilePushDevice.objects.create(auth_token=self.admin_token, installation_id=uuid.uuid4(), push_token='ExpoPushToken[admin_device]')
        record_measurement({'temp': 4, 'hum': 50})
        self.assertEqual(MobilePushDelivery.objects.count(), 0)
        self.create_incident()
        record_measurement({'temp': 13, 'hum': 60})
        self.assertEqual(MobilePushDelivery.objects.count(), 1)
        self.assertEqual(MobilePushDelivery.objects.first().device.auth_token.user, self.tech)

    def test_ticket_and_receipt_with_custom_sound(self):
        from .models import MobilePushDelivery
        from .mobile_push import process_one, PUSH_URL, RECEIPTS_URL
        from django.utils import timezone
        self.register()
        incident = self.create_incident()
        with patch('monitoring.mobile_push._post', return_value={'status':'ok','id':'ticket-123'}) as post:
            self.assertTrue(process_one())
            url, message = post.call_args.args
            self.assertEqual(url, PUSH_URL)
            self.assertEqual(message['sound'], 'alarm.wav')
            self.assertEqual(message['channelId'], 'coldwatch-alerts-v1')
            self.assertEqual(message['data']['incidentId'], incident.pk)
            self.assertEqual(message['to'], self.push_token)
            self.assertNotIn('12', message['body'])
        job = MobilePushDelivery.objects.get()
        self.assertEqual(job.status, MobilePushDelivery.TICKET)
        job.next_attempt_at = timezone.now()
        job.save()
        with patch('monitoring.mobile_push._post', return_value={'ticket-123':{'status':'ok'}}) as post:
            self.assertTrue(process_one())
            self.assertEqual(post.call_args.args, (RECEIPTS_URL, {'ids':['ticket-123']}))
        job.refresh_from_db()
        self.assertEqual(job.status, MobilePushDelivery.ACCEPTED)

    def test_network_retry_and_invalid_destination(self):
        from .models import MobilePushDelivery, MobilePushDevice
        from .mobile_push import process_one
        from django.utils import timezone
        import requests
        self.register()
        self.create_incident()
        with patch('monitoring.mobile_push._post', side_effect=requests.Timeout):
            self.assertTrue(process_one())
        job = MobilePushDelivery.objects.get()
        self.assertEqual(job.status, MobilePushDelivery.PENDING)
        self.assertEqual(job.attempts, 1)
        self.assertGreater(job.next_attempt_at, timezone.now())
        MobilePushDelivery.objects.update(next_attempt_at=timezone.now())
        with patch('monitoring.mobile_push._post', return_value={'status':'error','details':{'error':'DeviceNotRegistered'}}):
            self.assertTrue(process_one())
        self.assertFalse(MobilePushDevice.objects.exists())
        self.assertFalse(MobilePushDelivery.objects.exists())

    def test_revocation_and_unregistration(self):
        from .models import MobilePushDevice, MobilePushDelivery
        self.register()
        self.create_incident()
        self.assertEqual(self.api.post('/api/mobile/push-device/unregister', {'installation_id':self.installation}, format='json').status_code, 204)
        self.assertFalse(MobilePushDelivery.objects.exists())
        self.register()
        self.assertEqual(self.api.post('/api/logout', {}, format='json').status_code, 204)
        self.assertFalse(MobilePushDevice.objects.exists())
        self.assertEqual(self.api.get('/api/me').status_code, 401)

    def test_role_change_excludes_pending_delivery(self):
        from .models import MobilePushDelivery
        from .mobile_push import process_one
        self.register()
        self.create_incident()
        self.tech.groups.add(Group.objects.get(name='ADMIN'))
        with patch('monitoring.mobile_push._post') as post:
            self.assertTrue(process_one())
            post.assert_not_called()
        self.assertEqual(MobilePushDelivery.objects.get().status, MobilePushDelivery.SKIPPED)

    def test_resolved_incident_never_sends_queued_alert(self):
        from .models import MobilePushDelivery
        from .mobile_push import process_one
        self.register()
        incident = self.create_incident()
        Incident.objects.filter(pk=incident.pk).update(status=Incident.RESOLVED)
        with patch('monitoring.mobile_push._post') as post:
            self.assertTrue(process_one())
            post.assert_not_called()
        self.assertEqual(MobilePushDelivery.objects.get().status, MobilePushDelivery.SKIPPED)

    def test_device_token_rotation_discards_pending_old_jobs(self):
        from .models import MobilePushDevice, MobilePushDelivery
        self.register()
        self.create_incident()
        self.payload['push_token'] = 'ExpoPushToken[new_device]'
        self.assertEqual(self.register().status_code, 201)
        self.assertEqual(MobilePushDevice.objects.get().push_token, 'ExpoPushToken[new_device]')
        self.assertFalse(MobilePushDelivery.objects.exists())
