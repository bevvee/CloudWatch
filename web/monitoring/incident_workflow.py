"""The web and mobile clients share a single incident workflow."""
from django.db import transaction
from django.utils import timezone

from .models import Comment, Event, Incident


class WorkflowError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


@transaction.atomic
def apply_action(pk, user, action, text=""):
    # Recheck permissions at the point of mutation, even if the UI hides actions.
    from .roles import is_technician
    if not is_technician(user):
        raise WorkflowError("Technicien requis.", 403)

    incident = Incident.objects.select_for_update().get(pk=pk)
    if action not in ("acknowledge", "resolve", "comment"):
        raise WorkflowError("Action inconnue.")
    if action == "acknowledge" and incident.status != Incident.OPEN:
        raise WorkflowError("Cet incident n'est plus ouvert.", 409)
    if action == "resolve" and incident.status == Incident.RESOLVED:
        raise WorkflowError("Cet incident est déjà clôturé.", 409)
    if action in ("acknowledge", "comment"):
        if not isinstance(text, str) or not text.strip() or len(text.strip()) > 2000:
            raise WorkflowError("Un message de 1 à 2000 caractères est requis.")
        text = text.strip()
        Comment.objects.create(incident=incident, user=user, text=text)
    else:
        # The web workflow allows closing an open or acknowledged incident without text.
        text = ""
    if action == "acknowledge":
        incident.status = Incident.ACK
        incident.acknowledged_at = timezone.now()
        incident.acknowledged_by = user
        incident.save(update_fields=["status", "acknowledged_at", "acknowledged_by"])
    elif action == "resolve":
        incident.status = Incident.RESOLVED
        incident.resolved_at = timezone.now()
        incident.resolved_by = user
        incident.save(update_fields=["status", "resolved_at", "resolved_by"])
    Event.objects.create(
        incident=incident, actor=user,
        action={"acknowledge": "acknowledged", "resolve": "resolved", "comment": "comment"}[action],
        detail=text[:250] if action == "comment" else text,
    )
    return incident
