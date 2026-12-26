"""Authenticated mobile notification registration and durable Expo push delivery."""
import logging
import os
import re
import uuid
from datetime import timedelta

import requests
from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.authentication import TokenAuthentication
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import Incident, MobilePushDelivery, MobilePushDevice, Notification
from .roles import is_technician, mobile_role

log = logging.getLogger(__name__)
PUSH_URL = 'https://exp.host/--/api/v2/push/send'
RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts'
TOKEN_RE = re.compile(r'(?:ExpoPushToken|ExponentPushToken)\[[A-Za-z0-9_-]{1,180}\]')
MAX_AGE = timedelta(hours=1)
RECEIPT_DELAY = timedelta(minutes=15)
MAX_ATTEMPTS = 7


def _installation(data):
    try:
        return uuid.UUID(str(data.get('installation_id', ''))) if isinstance(data, dict) else None
    except (ValueError, TypeError, AttributeError):
        return None


@api_view(['GET'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def mobile_me(request):
    role = mobile_role(request.user)
    if not role:
        return Response({'detail': 'Compte non autorisé.'}, status=403)
    return Response({'username': request.user.username, 'role': role, 'technician': role == 'technician'})


@api_view(['POST'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
@transaction.atomic
def register_device(request):
    if not is_technician(request.user):
        return Response({'detail': 'Technicien requis.'}, status=403)
    installation = _installation(request.data)
    push_token = request.data.get('push_token') if isinstance(request.data, dict) else None
    if installation is None or not isinstance(push_token, str) or not TOKEN_RE.fullmatch(push_token):
        return Response({'detail': 'Identifiant de notification invalide.'}, status=400)
    # Serialize concurrent registrations for this user. Remove an old installation/token
    # association and its queued jobs rather than transferring older alerts to another account.
    User.objects.select_for_update().get(pk=request.user.pk)
    existing = MobilePushDevice.objects.select_for_update().filter(
        Q(installation_id=installation) | Q(push_token=push_token)
    )
    for device in existing:
        if (device.auth_token_id == request.auth.pk and
                device.installation_id == installation and device.push_token == push_token):
            device.save(update_fields=['updated_at'])
            return Response({'registered': True})
    existing.delete()
    MobilePushDevice.objects.create(auth_token=request.auth, installation_id=installation, push_token=push_token)
    return Response({'registered': True}, status=201)


@api_view(['POST'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def unregister_device(request):
    installation = _installation(request.data)
    if installation is None:
        return Response({'detail': 'Identifiant invalide.'}, status=400)
    MobilePushDevice.objects.filter(auth_token=request.auth, installation_id=installation).delete()
    return Response(status=204)


def queue_incident_push(incident):
    """Run inside the measurement transaction so queue and incident commit together."""
    devices = (
        MobilePushDevice.objects.filter(
            auth_token__user__is_active=True,
            auth_token__user__is_superuser=False,
            auth_token__user__groups__name='TECHNICIAN',
        )
        .exclude(auth_token__user__groups__name='ADMIN')
        .distinct()
    )
    # Lock destinations while writing the FK-backed jobs so a simultaneous logout
    # cannot delete a selected device between the query and the insert.
    eligible = devices.values('pk')
    locked_devices = MobilePushDevice.objects.filter(pk__in=eligible).select_for_update().order_by('pk')
    now = timezone.now()
    MobilePushDelivery.objects.bulk_create([
        MobilePushDelivery(incident=incident, device=device, next_attempt_at=now)
        for device in locked_devices
    ], ignore_conflicts=True)


def _post(url, data):
    headers = {'Accept': 'application/json', 'Content-Type': 'application/json'}
    # Optional enhanced push security (configured by the Expo project owner).
    access_token = os.getenv('EXPO_ACCESS_TOKEN', '').strip()
    if access_token:
        headers['Authorization'] = 'Bearer ' + access_token
    response = requests.post(url, json=data, headers=headers, timeout=(5, 15))
    response.raise_for_status()
    result = response.json()
    if not isinstance(result, dict) or result.get('errors'):
        raise ValueError('Invalid Expo response')
    return result.get('data')


def _finish(job, state, code=''):
    job.status = state
    job.last_error = code[:100]
    job.save(update_fields=['status', 'last_error'])


def _retry(job, code):
    job.attempts += 1
    job.last_error = code[:100]
    if job.attempts >= MAX_ATTEMPTS:
        job.status = MobilePushDelivery.FAILED
    else:
        job.next_attempt_at = timezone.now() + timedelta(seconds=min(900, 15 * 2 ** (job.attempts - 1)))
    job.save(update_fields=['attempts', 'status', 'last_error', 'next_attempt_at'])


def _provider_error(job, result):
    details = result.get('details')
    code = details.get('error', 'ExpoRejected') if isinstance(details, dict) else 'ExpoRejected'
    # Never log provider messages; they may contain the destination token.
    if code == 'DeviceNotRegistered':
        job.device.delete()  # also removes pending jobs and invalid token
    elif code in ('MessageRateExceeded', 'ProviderError'):
        _retry(job, code)
    else:
        _finish(job, MobilePushDelivery.FAILED, 'ExpoRejected')
        log.warning('Push rejected for incident %s (check Expo credentials/configuration)', job.incident_id)


@transaction.atomic
def process_one():
    """Deliver/check a single due job. Use one push_worker service in production."""
    now = timezone.now()
    job = (
        MobilePushDelivery.objects.select_for_update()
        .filter(status__in=[MobilePushDelivery.PENDING, MobilePushDelivery.TICKET], next_attempt_at__lte=now)
        .order_by('next_attempt_at', 'pk').first()
    )
    if not job:
        return False
    device = job.device
    user = device.auth_token.user
    if not user.is_active or not is_technician(user):
        _finish(job, MobilePushDelivery.SKIPPED, 'NotTechnician')
        return True
    if job.status == MobilePushDelivery.TICKET:
        try:
            data = _post(RECEIPTS_URL, {'ids': [job.ticket_id]})
            receipt = data.get(job.ticket_id) if isinstance(data, dict) else None
            if not isinstance(receipt, dict):
                _retry(job, 'ReceiptNotReady')
            elif receipt.get('status') == 'ok':
                _finish(job, MobilePushDelivery.ACCEPTED)
            elif receipt.get('status') == 'error':
                _provider_error(job, receipt)
            else:
                _retry(job, 'InvalidReceipt')
        except (requests.RequestException, ValueError):
            _retry(job, 'ReceiptRequestFailed')
        return True
    # Alerts that became irrelevant while queued should not be sent.
    incident = job.incident
    expires = incident.created_at + MAX_AGE
    if incident.status != Incident.OPEN or expires <= now or not Notification.objects.filter(
        user=user, incident=incident, seen=False,
    ).exists():
        _finish(job, MobilePushDelivery.SKIPPED, 'NotOpenOrUnread')
        return True
    message = {
        'to': device.push_token,
        'title': 'ColdWatch · Intervention requise',
        'body': 'Un nouvel incident est ouvert. Consultez ColdWatch.',
        'sound': 'alarm.wav',
        'priority': 'high',
        'channelId': 'coldwatch-alerts-v1',
        'expiration': int(expires.timestamp()),
        'data': {'incidentId': incident.pk, 'type': 'coldwatch_incident'},
    }
    try:
        result = _post(PUSH_URL, message)
        if isinstance(result, list):
            result = result[0] if result else None
        if not isinstance(result, dict):
            raise ValueError('Invalid ticket')
        if result.get('status') == 'ok' and result.get('id'):
            job.ticket_id = result['id']
            job.status = MobilePushDelivery.TICKET
            job.attempts = 0
            job.next_attempt_at = now + RECEIPT_DELAY
            job.last_error = ''
            job.save(update_fields=['ticket_id', 'status', 'attempts', 'next_attempt_at', 'last_error'])
        elif result.get('status') == 'error':
            _provider_error(job, result)
        else:
            _retry(job, 'InvalidTicket')
    except (requests.RequestException, ValueError):
        _retry(job, 'PushRequestFailed')
    return True
