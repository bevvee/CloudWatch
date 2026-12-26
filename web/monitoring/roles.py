def is_admin(user):
    return user.is_authenticated and (
        user.is_superuser or user.groups.filter(name="ADMIN").exists()
    )


def role_context(request):
    return {"is_admin": is_admin(request.user)}


def is_technician(user):
    # Admin takes precedence for users accidentally assigned to both groups.
    return (user.is_authenticated and not is_admin(user)
            and user.groups.filter(name="TECHNICIAN").exists())


def mobile_role(user):
    if is_admin(user):
        return "admin"
    if is_technician(user):
        return "technician"
    return None
