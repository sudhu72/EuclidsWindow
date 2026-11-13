"""Spaced review scheduling for Notebook claim cards (a small SM-2).

Grades: 0 = again (blank), 1 = hard, 2 = good, 3 = easy. A card starts due
immediately; each review sets the next interval from the grade and the
card's ease. Pure functions, so the schedule is testable without a DB.
"""
from datetime import datetime, timedelta
from typing import Tuple

MIN_EASE, MAX_EASE = 1.3, 3.0
AGAIN_MINUTES = 10


def schedule(grade: int, interval_days: float, ease: float, reviews: int) -> Tuple[float, float, datetime]:
    """Return (new_interval_days, new_ease, due_at) for a card graded now."""
    grade = max(0, min(int(grade), 3))
    ease = max(MIN_EASE, min(ease or 2.5, MAX_EASE))
    now = datetime.utcnow()
    if grade == 0:
        return 0.0, max(MIN_EASE, ease - 0.2), now + timedelta(minutes=AGAIN_MINUTES)
    if grade == 1:
        interval = max(1.0, interval_days * 1.2) if reviews else 1.0
        ease = max(MIN_EASE, ease - 0.15)
    elif grade == 2:
        interval = 1.0 if interval_days < 1 else (3.0 if interval_days < 3 else interval_days * ease)
    else:
        interval = 3.0 if interval_days < 1 else interval_days * ease * 1.3
        ease = min(MAX_EASE, ease + 0.15)
    interval = round(min(interval, 365.0), 2)
    return interval, round(ease, 2), now + timedelta(days=interval)
