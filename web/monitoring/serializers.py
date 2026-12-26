from rest_framework import serializers
from .models import Reading,Incident,Comment,Notification
class ReadingSerializer(serializers.ModelSerializer):
 class Meta:
  model=Reading;fields=['id','temp','hum','created_at'];read_only_fields=['id','created_at']
 def validate_temp(self,value):
  if not -50<=value<=100:raise serializers.ValidationError('Température hors plage plausible')
  return value
class IncidentSerializer(serializers.ModelSerializer):
 class Meta:
  model=Incident;fields=['id','title','status','reading','created_at','acknowledged_at','resolved_at']
class CommentSerializer(serializers.ModelSerializer):
 username=serializers.CharField(source='user.username',read_only=True)
 class Meta:
  model=Comment;fields=['id','username','text','created_at']
class NotificationSerializer(serializers.ModelSerializer):
 class Meta:
  model=Notification;fields=['id','incident','seen','created_at']


class MobileIncidentSerializer(IncidentSerializer):
    measurement = ReadingSerializer(source="reading", read_only=True)
    acknowledged_by = serializers.CharField(source="acknowledged_by.username", read_only=True, default=None)
    resolved_by = serializers.CharField(source="resolved_by.username", read_only=True, default=None)

    class Meta(IncidentSerializer.Meta):
        fields = IncidentSerializer.Meta.fields + ["measurement", "acknowledged_by", "resolved_by"]


from .models import Event


class EventSerializer(serializers.ModelSerializer):
    username = serializers.CharField(source="actor.username", read_only=True, default=None)

    class Meta:
        model = Event
        fields = ["id", "username", "action", "detail", "created_at"]


class IncidentDetailSerializer(MobileIncidentSerializer):
    comments = CommentSerializer(many=True, read_only=True)
    events = EventSerializer(many=True, read_only=True)

    class Meta(MobileIncidentSerializer.Meta):
        fields = MobileIncidentSerializer.Meta.fields + ["comments", "events"]
