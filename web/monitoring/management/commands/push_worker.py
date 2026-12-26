import logging
import time

from django.core.management.base import BaseCommand
from django.db import close_old_connections

from monitoring.mobile_push import process_one

log = logging.getLogger(__name__)


class Command(BaseCommand):
    help = 'Process the durable Expo push outbox (run one independent worker).'

    def add_arguments(self, parser):
        parser.add_argument('--once', action='store_true')

    def handle(self, *args, **options):
        self.stdout.write('ColdWatch push worker started')
        while True:
            close_old_connections()
            try:
                processed = process_one()
            except Exception:
                # Avoid logging request objects or push destination tokens.
                log.error('Push worker failed to process a job; retrying')
                processed = False
            finally:
                close_old_connections()
            if options['once']:
                return
            if not processed:
                time.sleep(3)
