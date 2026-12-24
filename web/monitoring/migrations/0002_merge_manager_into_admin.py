from django.db import migrations


def merge_roles(apps, schema_editor):
    groups = apps.get_model("auth", "Group").objects.using(schema_editor.connection.alias)
    manager = groups.filter(name="MANAGER").first()
    if manager is None:
        return
    admin = groups.filter(name="ADMIN").first()
    if admin is None:
        manager.name = "ADMIN"
        manager.save(update_fields=["name"])
        return
    admin.user_set.add(*manager.user_set.all())
    admin.permissions.add(*manager.permissions.all())
    manager.delete()


class Migration(migrations.Migration):
    dependencies = [
        ("monitoring", "0001_initial"),
        ("auth", "0012_alter_user_first_name_max_length"),
    ]
    operations = [migrations.RunPython(merge_roles)]
