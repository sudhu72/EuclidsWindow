"""Compass Room solves are read back from the learner's events."""

def test_constructions_are_read_back_from_events():
    from app.services.mastery import constructions

    class Ev:
        def __init__(self, ref): self.source_ref = ref

    evs = [Ev("room:i1:5"), Ev("room:i1:4"), Ev("room:i1:4"), Ev("room:sss:4"), Ev("lesson-quiz"), Ev(None)]
    assert constructions(evs) == {"i1": 4, "sss": 4}
