"""Database models for conversations, concepts, users, and resources."""
import uuid
from datetime import datetime

from sqlalchemy import Boolean, Column, DateTime, Float, ForeignKey, Integer, String, Table, Text
from sqlalchemy.orm import relationship

from .base import Base


def generate_uuid() -> str:
    return str(uuid.uuid4())


# Association tables
concept_prerequisites = Table(
    "concept_prerequisites",
    Base.metadata,
    Column("concept_id", String(36), ForeignKey("concepts.id"), primary_key=True),
    Column("prerequisite_id", String(36), ForeignKey("concepts.id"), primary_key=True),
)

concept_resources = Table(
    "concept_resources",
    Base.metadata,
    Column("concept_id", String(36), ForeignKey("concepts.id"), primary_key=True),
    Column("resource_id", String(36), ForeignKey("resources.id"), primary_key=True),
)


class User(Base):
    """User account."""
    __tablename__ = "users"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    email = Column(String(255), unique=True, nullable=False, index=True)
    hashed_password = Column(String(255), nullable=False)
    name = Column(String(128), nullable=True)
    learning_level = Column(String(32), default="beginner")  # beginner, intermediate, advanced
    is_active = Column(Boolean, default=True)
    # A browser's guest profile (no login): id from the ew_guest cookie.
    is_guest = Column(Boolean, nullable=False, default=False)
    # Can change server-wide things: settings, the shared library, tuning.
    is_admin = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    conversations = relationship("Conversation", back_populates="user")
    progress = relationship("UserProgress", back_populates="user")


class Conversation(Base):
    __tablename__ = "conversations"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    user_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    title = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    user = relationship("User", back_populates="conversations")
    messages = relationship("Message", back_populates="conversation", order_by="Message.created_at")


class Message(Base):
    __tablename__ = "messages"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    conversation_id = Column(String(36), ForeignKey("conversations.id"), nullable=False)
    role = Column(String(16), nullable=False)
    content = Column(Text, nullable=False)
    visualization_id = Column(String(64), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    conversation = relationship("Conversation", back_populates="messages")


class UserProgress(Base):
    """Track user's progress on concepts."""
    __tablename__ = "user_progress"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    user_id = Column(String(36), ForeignKey("users.id"), nullable=False)
    concept_slug = Column(String(64), nullable=False)
    status = Column(String(32), default="not_started")  # not_started, in_progress, completed
    score = Column(Integer, nullable=True)  # Quiz score if applicable
    last_accessed = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="progress")


class Concept(Base):
    """Mathematical concept for the knowledge graph."""
    __tablename__ = "concepts"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    slug = Column(String(64), unique=True, nullable=False, index=True)
    name = Column(String(128), nullable=False)
    description = Column(Text, nullable=True)
    level = Column(Integer, default=0)
    category = Column(String(64), nullable=True)
    euclid_ref = Column(String(64), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    prerequisites = relationship(
        "Concept",
        secondary=concept_prerequisites,
        primaryjoin=id == concept_prerequisites.c.concept_id,
        secondaryjoin=id == concept_prerequisites.c.prerequisite_id,
        backref="leads_to",
    )
    resources = relationship("Resource", secondary=concept_resources, back_populates="concepts")


class EuclidEntry(Base):
    """Entry from Euclid's Elements."""
    __tablename__ = "euclid_entries"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    reference = Column(String(32), unique=True, nullable=False, index=True)
    book = Column(Integer, nullable=False)
    entry_type = Column(String(32), nullable=False)
    number = Column(Integer, nullable=False)
    original_text = Column(Text, nullable=False)
    modern_text = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class Resource(Base):
    """Learning resource (book, video, course, etc.)."""
    __tablename__ = "resources"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    title = Column(String(255), nullable=False)
    author = Column(String(255), nullable=True)
    resource_type = Column(String(32), nullable=False)
    difficulty = Column(String(32), nullable=True)
    url = Column(String(512), nullable=True)
    isbn = Column(String(32), nullable=True)
    description = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    concepts = relationship("Concept", secondary=concept_resources, back_populates="resources")


class EvalRun(Base):
    """Stored evaluation reports for trend tracking."""

    __tablename__ = "eval_runs"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    mode = Column(String(32), nullable=False, default="catalog")
    total_prompts = Column(Integer, nullable=False, default=0)
    avg_duration_ms = Column(Integer, nullable=False, default=0)
    visualization_coverage = Column(Float, nullable=False, default=0.0)
    avg_checks_pass_rate = Column(Float, nullable=False, default=0.0)
    timeout_count = Column(Integer, nullable=False, default=0)
    error_count = Column(Integer, nullable=False, default=0)
    report_json = Column(Text, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)


class Card(Base):
    """One atomic note the learner keeps: a claim in a full sentence with its
    evidence, or an open question. Cards link to a concept-graph node so the
    Notebook can lay them out by concept, Heptabase-whiteboard style."""

    __tablename__ = "cards"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    user_id = Column(String(36), ForeignKey("users.id"), nullable=True, index=True)
    kind = Column(String(16), nullable=False, default="claim")  # claim | question
    claim = Column(Text, nullable=False)          # one sentence (or the question)
    evidence = Column(Text, nullable=True)        # why it's true / what it rests on
    topic = Column(String(300), nullable=True)    # the lesson/chat topic it came from
    concept_id = Column(String(128), nullable=True, index=True)  # concept-graph node id
    concept_name = Column(String(200), nullable=True)
    source = Column(String(16), nullable=False, default="manual")  # chat | lesson | polya | manual
    source_ref = Column(String(300), nullable=True)   # conversation id, scene title, ...
    status = Column(String(16), nullable=False, default="open")  # questions: open | answered
    # Spaced review (claim cards only): when it is next due, the current
    # interval in days, an ease factor, and how many times it was reviewed.
    due_at = Column(DateTime, nullable=True, default=datetime.utcnow)
    interval_days = Column(Float, nullable=False, default=0.0)
    ease = Column(Float, nullable=False, default=2.5)
    reviews = Column(Integer, nullable=False, default=0)
    last_grade = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class PracticeAttempt(Base):
    """One graded Want / Have / Plan / Execute grid from the Practice tab.
    Per-area scores (0-3) let the learner see which habit is improving."""

    __tablename__ = "practice_attempts"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    user_id = Column(String(36), ForeignKey("users.id"), nullable=True, index=True)
    problem_id = Column(String(200), nullable=False)
    source = Column(String(32), nullable=False)
    subject = Column(String(64), nullable=True)
    mode = Column(String(16), nullable=False, default="tutor")  # tutor | drill
    want_score = Column(Integer, nullable=False, default=0)
    have_score = Column(Integer, nullable=False, default=0)
    plan_score = Column(Integer, nullable=False, default=0)
    execute_score = Column(Integer, nullable=False, default=0)
    answer_correct = Column(Boolean, nullable=True)
    seconds = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)


class LearningEvent(Base):
    """One piece of evidence about how well the learner knows a concept: a
    probe answer, a lesson-quiz answer, a graded practice grid, a card recall,
    or (score NULL) simply having studied it in a lesson. Mastery is computed
    from these on read, so the rule can change without migrating data."""

    __tablename__ = "learning_events"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    user_id = Column(String(36), ForeignKey("users.id"), nullable=True, index=True)
    concept_key = Column(String(160), nullable=False, index=True)  # concept-graph id, else normalised name
    concept_id = Column(String(128), nullable=True)
    concept_name = Column(String(200), nullable=False)
    kind = Column(String(16), nullable=False)  # probe | quiz | practice | review | lesson
    score = Column(Float, nullable=True)       # 0..1, NULL = exposure only
    source_ref = Column(String(300), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)


class Classroom(Base):
    """A teacher's class. Students join with ``code``; the teacher sets work
    and sees each student's progress and access needs."""

    __tablename__ = "classrooms"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    teacher_id = Column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    code = Column(String(12), unique=True, nullable=False, index=True)
    # The syllabus the class follows (syllabus mode), if any.
    syllabus_id = Column(String(20), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class ClassMember(Base):
    """A student in a class (a logged-in user or a browser's guest profile)."""

    __tablename__ = "class_members"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    class_id = Column(String(36), ForeignKey("classrooms.id"), nullable=False, index=True)
    user_id = Column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    display_name = Column(String(80), nullable=False)
    # The access profile the teacher set (JSON, see frontend access.ts); the
    # student's browser applies it when ``access_set_at`` is newer than its own.
    access = Column(Text, nullable=True)
    access_set_at = Column(DateTime, nullable=True)
    joined_at = Column(DateTime, default=datetime.utcnow)


class Assignment(Base):
    """Work a teacher sets: a lesson or practice on a topic."""

    __tablename__ = "assignments"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    class_id = Column(String(36), ForeignKey("classrooms.id"), nullable=False, index=True)
    kind = Column(String(16), nullable=False)  # lesson | practice
    topic = Column(String(300), nullable=False)
    note = Column(String(300), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
