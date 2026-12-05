"""Shared FastAPI dependencies.

Kept separate from ``main.py`` so routers (which ``main.py`` imports) can
depend on auth without a circular import back into ``main``.
"""
from typing import Optional

from fastapi import Depends, Header, Request
from fastapi import HTTPException
from sqlalchemy.orm import Session

from .db import User, get_db
from .services import UserService

__all__ = ["get_db", "get_current_user", "get_learner", "require_admin", "require_user"]


def get_current_user(
    authorization: Optional[str] = Header(None),
    db: Session = Depends(get_db),
) -> Optional[User]:
    """Get current user from Authorization header (optional)."""
    if not authorization:
        return None
    if not authorization.startswith("Bearer "):
        return None
    token = authorization[7:]
    service = UserService(db)
    return service.get_user_from_token(token)


def require_user(
    authorization: str = Header(...),
    db: Session = Depends(get_db),
) -> User:
    """Require authenticated user."""
    if not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Invalid authorization header")
    token = authorization[7:]
    service = UserService(db)
    user = service.get_user_from_token(token)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    return user


def get_learner(
    request: Request,
    user: Optional[User] = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Optional[User]:
    """Whose data a request reads and writes: the logged-in user, else this
    browser's guest profile (``ew_guest`` cookie, or the X-Euclid-Guest header
    for tools such as the MCP server). None, the shared anonymous pool, only
    for requests that carry neither."""
    if user:
        return user
    from .services import guests

    gid = request.cookies.get(guests.GUEST_COOKIE) or request.headers.get(guests.GUEST_HEADER)
    return guests.get_or_create(db, gid) if gid else None


def require_admin(user: Optional[User] = Depends(get_current_user)) -> User:
    """Server-wide changes (settings and API keys, the shared library, model
    tuning) belong to the administrator, not to every visitor."""
    if user is None or not getattr(user, "is_admin", False):
        raise HTTPException(
            status_code=403,
            detail="Only the administrator can change this. Log in with the administrator account "
                   "(the first account registered on this server, or ADMIN_EMAIL).",
        )
    return user
