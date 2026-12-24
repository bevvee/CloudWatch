def is_admin(user):
    return user.is_authenticated and (
        user.is_superuser or user.groups.filter(name="ADMIN").exists()
    )


def role_context(request):
    return {"is_admin": is_admin(request.user)}
