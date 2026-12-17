from datetime import datetime,timedelta
from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.contrib.auth import logout
from django.db.models import Q
from django.http import JsonResponse,HttpResponseForbidden
from django.shortcuts import render,get_object_or_404,redirect
from django.utils import timezone
from django.utils.dateparse import parse_date,parse_time
from django.views.decorators.http import require_POST
from rest_framework import generics,status
from rest_framework.decorators import api_view,permission_classes,authentication_classes
from rest_framework.permissions import AllowAny,IsAuthenticated
from rest_framework.response import Response
from rest_framework.authentication import SessionAuthentication
from .models import Reading,Incident,Comment,Event,Notification,Settings
from .serializers import ReadingSerializer,IncidentSerializer,CommentSerializer,NotificationSerializer
from .services import record_measurement,current_settings

def operator(user):return user.is_authenticated and user.groups.filter(name='TECHNICIAN').exists() and not user.is_superuser
@login_required
def dashboard(request):
 latest=Reading.objects.first();config=current_settings()
 readings=list(Reading.objects.order_by('-created_at')[:8]);readings.reverse()
 active=Incident.objects.exclude(status=Incident.RESOLVED).count()
 stale=not latest or latest.created_at<timezone.now()-timedelta(minutes=config.stale_minutes)
 return render(request,'monitoring/dashboard.html',{'latest':latest,'config':config,'readings':readings,'chart_readings':[{'temp':r.temp,'hum':r.hum,'created_at':r.created_at.isoformat()} for r in readings],'active':active,'stale':stale,'incident_count':Incident.objects.count(),'unread':Notification.objects.filter(user=request.user,seen=False).count()})
@login_required
def incidents(request):return render(request,'monitoring/incidents.html',{'incidents':Incident.objects.select_related('reading').all()[:100]})
@login_required
def incident_detail(request,pk):
 incident=get_object_or_404(Incident,pk=pk)
 return render(request,'monitoring/detail.html',{'can_operate':operator(request.user),'incident':incident,'comments':incident.comments.select_related('user'),'events':incident.events.select_related('actor')})
@login_required
def history(request):return render(request,'monitoring/history.html',{'readings':Reading.objects.all()[:200]})
@login_required
def notifications(request):return render(request,'monitoring/notifications.html',{'notifications':Notification.objects.filter(user=request.user).select_related('incident')[:100]})
@login_required
def configuration(request):
 config=current_settings()
 can_configure=request.user.groups.filter(name="MANAGER").exists() and not request.user.is_superuser
 if request.method=='POST':
  if not can_configure:return HttpResponseForbidden('Seul un manager peut modifier la configuration.')
  try:
   low=float(request.POST['min_temp']);high=float(request.POST['max_temp']);stale=int(request.POST['stale_minutes'])
   if low>=high or stale<1 or stale>10080:raise ValueError()
  except (ValueError,KeyError):return render(request,'monitoring/config.html',{'config':config,'error':'Valeurs invalides : minimum inférieur au maximum, délai entre 1 et 10080.'})
  config.min_temp=low;config.max_temp=high;config.stale_minutes=stale;config.save();return redirect('dashboard')
 return render(request,'monitoring/config.html',{'config':config,'can_configure':can_configure})
@require_POST
@login_required
def acknowledge(request,pk):
 if not operator(request.user):return HttpResponseForbidden('Opérateur requis')
 incident=get_object_or_404(Incident,pk=pk)
 if incident.status==Incident.OPEN:
  message=request.POST.get('text','').strip()
  if not message or len(message)>2000:return HttpResponseForbidden('Message requis')
  Comment.objects.create(incident=incident,user=request.user,text=message)
  incident.status=Incident.ACK;incident.acknowledged_at=timezone.now();incident.acknowledged_by=request.user;incident.save()
  Event.objects.create(incident=incident,actor=request.user,action='acknowledged',detail=message)
 return redirect('incident_detail',pk=pk)
@require_POST
@login_required
def resolve(request,pk):
 if not operator(request.user):return HttpResponseForbidden('Opérateur requis')
 incident=get_object_or_404(Incident,pk=pk)
 if incident.status!=Incident.RESOLVED:
  incident.status=Incident.RESOLVED;incident.resolved_at=timezone.now();incident.resolved_by=request.user;incident.save()
  Event.objects.create(incident=incident,actor=request.user,action='resolved')
 return redirect('incident_detail',pk=pk)
@require_POST
@login_required
def comment(request,pk):
 if not operator(request.user):return HttpResponseForbidden('Opérateur requis')
 incident=get_object_or_404(Incident,pk=pk);message=request.POST.get('text','').strip()
 if message and len(message)<=2000:
  Comment.objects.create(incident=incident,user=request.user,text=message)
  Event.objects.create(incident=incident,actor=request.user,action='comment',detail=message[:250])
 return redirect('incident_detail',pk=pk)
@require_POST
@login_required
def mark_seen(request,pk):
 Notification.objects.filter(pk=pk,user=request.user).update(seen=True)
 return redirect('notifications')
@api_view(['POST'])
@authentication_classes([])
@permission_classes([AllowAny])
def device_post(request):
    # 1. Validate incoming sensor data
    from django.conf import settings
    import secrets
    if not settings.DEVICE_KEY or not secrets.compare_digest(request.headers.get('X-Device-Key',''),settings.DEVICE_KEY):
        return Response({'detail':'Unauthorized device'},status=403)
    serializer = ReadingSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)

    # 2. Save reading and run existing monitoring logic
    reading = record_measurement(serializer.validated_data)

    # 3. Return API response
    return Response(
        ReadingSerializer(reading).data,
        status=status.HTTP_201_CREATED
    )
@api_view(['GET'])
@permission_classes([IsAuthenticated])
def api_data(request):return Response({'data':ReadingSerializer(Reading.objects.all()[:200],many=True).data})
@api_view(['GET'])
@permission_classes([IsAuthenticated])
def api_incidents(request):return Response(IncidentSerializer(Incident.objects.all()[:100],many=True).data)
@api_view(['GET'])
@permission_classes([IsAuthenticated])
def api_notifications(request):return Response(NotificationSerializer(Notification.objects.filter(user=request.user)[:100],many=True).data)

from django.contrib.auth.models import User,Group
from django.contrib.auth.forms import UserCreationForm
from django.db import transaction
from rest_framework.authtoken.models import Token
from django.contrib.auth import authenticate
@login_required
def accounts(request):

    # Check administrator permissions
    is_admin = (
        request.user.is_superuser
        or request.user.groups.filter(name="ADMIN").exists()
    )

    if not is_admin:
        raise PermissionDenied(
            "Seul l'administrateur peut créer des comptes."
        )

    form = UserCreationForm(request.POST or None)
    error = None

    if request.method == "POST":

        role = request.POST.get("role")

        if role not in ["MANAGER", "TECHNICIAN"]:
            error = "Rôle utilisateur invalide."

        elif form.is_valid():

            with transaction.atomic():

                user = form.save()

                group, created = Group.objects.get_or_create(
                    name=role
                )

                user.groups.add(group)

            return redirect("accounts")

    return render(
        request,
        "monitoring/accounts.html",
        {
            "form": form,
            "error": error,
            "is_admin": is_admin,
        }
    )
@api_view(['POST'])
@permission_classes([AllowAny])
def mobile_login(request):
 user=authenticate(username=request.data.get('username'),password=request.data.get('password'))
 if not user:return Response({'detail':'Invalid credentials'},status=401)
 return Response({'token':Token.objects.get_or_create(user=user)[0].key,'technician':operator(user)})
@api_view(['GET'])
@permission_classes([IsAuthenticated])
def analytics(request):
 if 'start_date' in request.query_params or 'end_date' in request.query_params or 'start_time' in request.query_params or 'end_time' in request.query_params:
  start_date=parse_date(request.query_params.get('start_date',''))
  end_date=parse_date(request.query_params.get('end_date',''))
  start_time_value=request.query_params.get('start_time','')
  end_time_value=request.query_params.get('end_time','')
  try:
   start_time=parse_time(start_time_value) if start_time_value else None
   end_time=parse_time(end_time_value) if end_time_value else None
  except ValueError:
   return Response({'detail':'Dates ou heures invalides'},status=400)
  if not start_date or not end_date or (start_time_value and not start_time) or (end_time_value and not end_time):
   return Response({'detail':'Dates ou heures invalides'},status=400)
  start_at=timezone.make_aware(datetime.combine(start_date,start_time or datetime.min.time()))
  if end_time:
   end_at=timezone.make_aware(datetime.combine(end_date,end_time))+timedelta(minutes=1)
  else:
   end_at=timezone.make_aware(datetime.combine(end_date+timedelta(days=1),datetime.min.time()))
  if start_at>=end_at:
   return Response({'detail':'La période sélectionnée est invalide'},status=400)
  rows=list(Reading.objects.filter(created_at__gte=start_at,created_at__lt=end_at).order_by('-created_at')[:5000]);rows.reverse()
  return Response(ReadingSerializer(rows,many=True).data)
 hours={'1':1,'24':24,'168':168}.get(request.query_params.get('hours'),24)
 rows=list(Reading.objects.filter(created_at__gte=timezone.now()-timedelta(hours=hours)).order_by('-created_at')[:5000]);rows.reverse()
 return Response(ReadingSerializer(rows,many=True).data)
@api_view(['POST'])
@permission_classes([IsAuthenticated])
@transaction.atomic
def mobile_action(request,pk):
 if not operator(request.user):return Response({'detail':'Forbidden'},status=403)
 incident=get_object_or_404(Incident.objects.select_for_update(),pk=pk)
 message=request.data.get('text','');action=request.data.get('action')
 if not isinstance(message,str) or not message.strip() or len(message)>2000:return Response({'detail':'Message required'},status=400)
 if action=='acknowledge' and incident.status==Incident.OPEN:
  incident.status=Incident.ACK;incident.acknowledged_by=request.user;incident.acknowledged_at=timezone.now()
 elif action=='resolve' and incident.status==Incident.ACK:
  incident.status=Incident.RESOLVED;incident.resolved_by=request.user;incident.resolved_at=timezone.now()
 elif action!='comment':return Response({'detail':'Invalid transition'},status=409)
 incident.save();Comment.objects.create(incident=incident,user=request.user,text=message);Event.objects.create(incident=incident,actor=request.user,action=action,detail=message)
 return Response(IncidentSerializer(incident).data)
