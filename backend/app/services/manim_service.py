"""Manim animation rendering service."""
import concurrent.futures
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from typing import Any, Callable, Dict, Optional
from uuid import uuid4

from ..cache import cache
from ..logging_config import logger

# Directory for rendered animations
ANIMATIONS_DIR = Path(__file__).resolve().parents[2] / "static" / "animations"
ANIMATIONS_DIR.mkdir(parents=True, exist_ok=True)

# Manim scenes directory
SCENES_DIR = Path(__file__).resolve().parents[1] / "manim_scenes"


class ManimService:
    """Service for rendering and caching Manim animations."""

    def __init__(self):
        self.animations_dir = ANIMATIONS_DIR
        self.scenes_dir = SCENES_DIR
        self.manim_cmd = [sys.executable, "-m", "manim"]
        self._jobs: Dict[str, Dict[str, Any]] = {}
        self._jobs_lock = threading.Lock()
        self._executor = concurrent.futures.ThreadPoolExecutor(max_workers=2)
        self._check_manim_available()

    def _check_manim_available(self) -> bool:
        """Check if Manim is installed."""
        try:
            result = subprocess.run(
                [*self.manim_cmd, "--version"],
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.manim_available = result.returncode == 0
            if self.manim_available:
                logger.info(f"Manim available: {result.stdout.strip()}")
            else:
                logger.warning("Manim not available on this system")
        except (subprocess.TimeoutExpired, FileNotFoundError):
            self.manim_available = False
            logger.warning("Manim not installed or not in PATH")
        return self.manim_available

    def get_animation_id(self, scene_name: str, **kwargs) -> str:
        """Generate unique ID for an animation based on parameters."""
        params_str = f"{scene_name}:{sorted(kwargs.items())}"
        return hashlib.md5(params_str.encode()).hexdigest()[:16]

    def get_cached_animation(self, animation_id: str) -> Optional[Dict[str, Any]]:
        """Get animation from cache if available."""
        # Check in-memory cache first
        cached = cache.get(f"animation:{animation_id}")
        if cached:
            return cached

        # Check if file exists on disk
        mp4_path = self.animations_dir / f"{animation_id}.mp4"
        gif_path = self.animations_dir / f"{animation_id}.gif"

        if mp4_path.exists():
            result = {
                "id": animation_id,
                "status": "completed",
                "url": f"/animations/{animation_id}.mp4",
                "format": "mp4",
            }
            cache.set(f"animation:{animation_id}", result, ttl=3600)
            return result

        if gif_path.exists():
            result = {
                "id": animation_id,
                "status": "completed",
                "url": f"/animations/{animation_id}.gif",
                "format": "gif",
            }
            cache.set(f"animation:{animation_id}", result, ttl=3600)
            return result

        return None

    def render_animation(
        self,
        scene_name: str,
        quality: str = "low",
        output_format: str = "gif",
        **kwargs,
    ) -> Dict[str, Any]:
        """
        Render a Manim animation.

        Args:
            scene_name: Name of the scene class to render
            quality: Manim quality setting (low, medium, high)
            output_format: Output format (gif or mp4)
            **kwargs: Additional parameters for the scene

        Returns:
            Dict with animation ID, status, and URL
        """
        animation_id = self.get_animation_id(scene_name, quality=quality, **kwargs)

        # Check cache first
        cached = self.get_cached_animation(animation_id)
        if cached:
            logger.info(f"Animation {animation_id} found in cache")
            return cached

        if not self.manim_available:
            return {
                "id": animation_id,
                "status": "error",
                "error": "Manim is not installed on this system",
            }

        # Find the scene file
        scene_file = self._find_scene_file(scene_name)
        if not scene_file:
            return {
                "id": animation_id,
                "status": "error",
                "error": f"Scene '{scene_name}' not found",
            }

        try:
            # Quality flags
            quality_flags = {
                "low": "-ql",
                "medium": "-qm",
                "high": "-qh",
            }
            quality_flag = quality_flags.get(quality, "-ql")

            # Create temp directory for rendering
            with tempfile.TemporaryDirectory() as tmpdir:
                # Build manim command
                cmd = [
                    *self.manim_cmd,
                    quality_flag,
                    str(scene_file),
                    scene_name,
                    "-o", animation_id,
                    "--media_dir", tmpdir,
                ]

                if output_format == "gif":
                    cmd.append("--format=gif")

                logger.info(f"Rendering animation: {' '.join(cmd)}")

                # Run manim
                result = subprocess.run(
                    cmd,
                    capture_output=True,
                    text=True,
                    timeout=120,  # 2 minute timeout
                    cwd=str(self.scenes_dir),
                )

                if result.returncode != 0:
                    logger.error(f"Manim render failed: {result.stderr}")
                    return {
                        "id": animation_id,
                        "status": "error",
                        "error": f"Render failed: {result.stderr[:500]}",
                    }

                # Find the output file
                output_file = self._find_output_file(tmpdir, animation_id, output_format)
                if not output_file:
                    return {
                        "id": animation_id,
                        "status": "error",
                        "error": "Output file not found after render",
                    }

                # Copy to animations directory
                ext = "gif" if output_format == "gif" else "mp4"
                dest_path = self.animations_dir / f"{animation_id}.{ext}"
                shutil.copy(output_file, dest_path)

                result = {
                    "id": animation_id,
                    "status": "completed",
                    "url": f"/animations/{animation_id}.{ext}",
                    "format": ext,
                }

                # Cache the result
                cache.set(f"animation:{animation_id}", result, ttl=3600)

                logger.info(f"Animation rendered successfully: {animation_id}")
                return result

        except subprocess.TimeoutExpired:
            return {
                "id": animation_id,
                "status": "error",
                "error": "Render timed out (>2 minutes)",
            }
        except Exception as e:
            logger.error(f"Animation render error: {e}")
            return {
                "id": animation_id,
                "status": "error",
                "error": str(e),
            }

    def start_render_animation(
        self,
        scene_name: str,
        quality: str = "low",
        output_format: str = "gif",
        **kwargs,
    ) -> Dict[str, Any]:
        """Start rendering in background and return job snapshot."""
        animation_id = self.get_animation_id(scene_name, quality=quality, **kwargs)
        cached = self.get_cached_animation(animation_id)
        if cached:
            return {**cached, "progress": 100}

        with self._jobs_lock:
            existing = self._jobs.get(animation_id)
            if existing and existing.get("status") in {"queued", "running"}:
                return dict(existing)
            self._jobs[animation_id] = {
                "id": animation_id,
                "scene_name": scene_name,
                "status": "queued",
                "progress": 5,
                "url": None,
                "format": output_format,
                "error": None,
            }

        self._executor.submit(
            self._run_render_job,
            animation_id,
            scene_name,
            quality,
            output_format,
            kwargs,
        )
        return self.get_animation_status(animation_id)

    def _run_render_job(
        self,
        animation_id: str,
        scene_name: str,
        quality: str,
        output_format: str,
        kwargs: Dict[str, Any],
    ) -> None:
        self._update_job(animation_id, status="running", progress=25)
        result = self.render_animation(
            scene_name=scene_name,
            quality=quality,
            output_format=output_format,
            **kwargs,
        )
        if result.get("status") == "completed":
            self._update_job(
                animation_id,
                status="completed",
                progress=100,
                url=result.get("url"),
                format=result.get("format"),
                error=None,
            )
            return
        self._update_job(
            animation_id,
            status="error",
            progress=100,
            error=result.get("error") or "Animation rendering failed",
        )

    def start_task(
        self,
        title: str,
        work: Callable[[str, Callable[[int, str], None]], Optional[Dict[str, Any]]],
    ) -> Dict[str, Any]:
        """Run arbitrary render work (e.g. a multi-act story) as a polled job.

        ``work(job_id, progress)`` gets the job id (to name its output file,
        so the cache/delete lookups by id find it) and a ``progress(pct,
        stage)`` callback, and returns ``{"url", "format"}`` or None.
        """
        job_id = f"story-{uuid4().hex[:12]}"
        with self._jobs_lock:
            self._jobs[job_id] = {
                "id": job_id,
                "scene_name": title,
                "status": "queued",
                "progress": 2,
                "stage": "Queued",
                "url": None,
                "format": None,
                "error": None,
            }
        self._executor.submit(self._run_task, job_id, work)
        return self.get_animation_status(job_id)

    def _run_task(self, job_id: str, work: Callable) -> None:
        self._update_job(job_id, status="running", progress=4)

        def progress(pct: int, stage: str) -> None:
            self._update_job(job_id, progress=max(4, min(int(pct), 99)), stage=stage)

        try:
            result = work(job_id, progress)
        except Exception as exc:  # noqa: BLE001 - surface any failure to the poller
            logger.exception(f"Animation task {job_id} failed")
            self._update_job(job_id, status="error", progress=100, error=str(exc))
            return
        if result and result.get("url"):
            self._update_job(job_id, status="completed", progress=100, stage="Done",
                             url=result["url"], format=result.get("format"), error=None)
        else:
            self._update_job(job_id, status="error", progress=100,
                             error="Could not produce an animation for this topic")

    def _update_job(self, animation_id: str, **updates) -> None:
        with self._jobs_lock:
            snapshot = self._jobs.get(animation_id) or {
                "id": animation_id,
                "scene_name": None,
                "status": "queued",
                "progress": 0,
                "url": None,
                "format": None,
                "error": None,
            }
            snapshot.update(updates)
            self._jobs[animation_id] = snapshot

    def get_animation_status(self, animation_id: str) -> Dict[str, Any]:
        """Get best known job status (running/cached/not_found)."""
        with self._jobs_lock:
            snapshot = self._jobs.get(animation_id)
            if snapshot and snapshot.get("status") in {"queued", "running"}:
                return dict(snapshot)
            if snapshot and snapshot.get("status") in {"completed", "error"}:
                return dict(snapshot)

        cached = self.get_cached_animation(animation_id)
        if cached:
            return {**cached, "progress": 100}

        return {
            "id": animation_id,
            "scene_name": None,
            "status": "not_found",
            "progress": 0,
            "error": "Animation not found",
        }

    def list_jobs(self, limit: int = 20) -> list[Dict[str, Any]]:
        with self._jobs_lock:
            jobs = list(self._jobs.values())[-max(1, min(limit, 100)) :]
        return [dict(job) for job in reversed(jobs)]

    def _find_scene_file(self, scene_name: str) -> Optional[Path]:
        """Find the Python file containing the scene."""
        if not self.scenes_dir.exists():
            return None

        for py_file in self.scenes_dir.glob("*.py"):
            content = py_file.read_text()
            if f"class {scene_name}" in content:
                return py_file

        return None

    def _find_output_file(
        self, media_dir: str, animation_id: str, output_format: str
    ) -> Optional[Path]:
        """Find the rendered output file in the media directory."""
        media_path = Path(media_dir)
        ext = "gif" if output_format == "gif" else "mp4"

        # Search for the file
        for path in media_path.rglob(f"*{animation_id}*.{ext}"):
            return path

        # Also check without the ID (manim might use scene name)
        for path in media_path.rglob(f"*.{ext}"):
            return path

        return None

    def list_available_scenes(self) -> list:
        """List all available animation scenes."""
        scenes = []
        if not self.scenes_dir.exists():
            return scenes

        for py_file in self.scenes_dir.glob("*.py"):
            if py_file.name.startswith("_"):
                continue
            content = py_file.read_text()
            # Find all Scene subclasses
            import re
            matches = re.findall(r"class (\w+)\(.*Scene\)", content)
            for match in matches:
                scenes.append({
                    "name": match,
                    "file": py_file.name,
                })

        return scenes

    def delete_animation(self, animation_id: str) -> bool:
        """Delete a cached animation."""
        cache.delete(f"animation:{animation_id}")

        deleted = False
        for ext in ["mp4", "gif"]:
            path = self.animations_dir / f"{animation_id}.{ext}"
            if path.exists():
                path.unlink()
                deleted = True
        # Story videos keep their storyboard and per-act parts beside the mp4.
        for extra in self.animations_dir.glob(f"{animation_id}.*"):
            if extra.suffix in {".json", ".mp4"} and extra.name != f"{animation_id}.mp4":
                extra.unlink(missing_ok=True)

        return deleted
