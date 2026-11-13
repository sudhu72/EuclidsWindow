"""Audience-reviewer pass on a storyboard, before any act is rendered.

Rendering is the expensive step (minutes of LLM codegen and Manim per act),
so pedagogy problems are cheapest to catch while the story is still JSON.
One call plays the part of a viewer at the learner's level and a teacher
who knows the chosen method, and returns either a pass or a revised
storyboard. A revision is accepted only if it still parses as a valid
story; anything else (timeout, babble, a shorter or thinner plan) keeps the
original, so this stage can only improve a video, never lose one.
"""

import json
import re
import textwrap
from typing import Callable, Optional

from ..logging_config import logger
from . import teaching_method

REVIEW_SYSTEM_PROMPT = textwrap.dedent("""\
You are the audience reviewer for a short animated maths explainer. You read
the storyboard twice: once as a viewer at the stated level who has never seen
this idea, and once as a teacher who knows the chosen teaching method.
Output ONLY a JSON object, no markdown fences, no commentary, either
  {"verdict": "pass", "notes": "one line on why it works"}
or
  {"verdict": "revise", "problems": ["each problem in one short sentence"], "story": { ...the full revised storyboard, same shape as the input... }}

Check, in this order, and revise if ANY fails:
1. ONE question. Every act moves toward the stated question; an act that
   answers a different question is cut or rewritten.
2. ONE idea per act, and something moves or changes on screen in every act.
   An act that only shows text, or that bundles two ideas, is split or cut.
3. Concrete before abstract. The first acts show specific objects and small
   numbers; symbols arrive only after the picture has made them obvious.
4. The hook comes before the answer. The viewer must want the answer before
   the aha act gives it; never state the conclusion in act 1.
5. The running example is the SAME in every act (same objects, same numbers).
6. The narration describes things in the order they appear in the visual, in
   words a viewer at this level already knows, 35-50 words per act.
7. The teaching-method rules below are followed.
8. Nothing is mathematically wrong.
When revising: keep the title, the question and the act count (4-6) unless a
rule forces a change; keep every "seconds" value; change as little as fixes
the problems. Do not pad narration with filler to reach the word count.
""")

REVIEW_PROMPT_TEMPLATE = textwrap.dedent("""\
{level_instruction}Teaching method in force:
{rules}

Storyboard to review:
{story_json}

Output the JSON verdict now.
""")


def review_story(llm, story: dict, level_instruction: str,
                 parse: Callable[[str], Optional[dict]]) -> tuple[dict, list[str]]:
    """Return (story_to_render, problems_found). Falls back to the input story."""
    method = teaching_method.METHODS.get(story.get("method", ""), teaching_method.METHODS["simulation"])
    shown = {k: story[k] for k in ("title", "question", "hook", "acts", "key_equation", "recap") if k in story}
    messages = [
        {"role": "system", "content": REVIEW_SYSTEM_PROMPT},
        {"role": "user", "content": REVIEW_PROMPT_TEMPLATE.format(
            level_instruction=level_instruction, rules=method["rules"],
            story_json=json.dumps(shown, ensure_ascii=False, indent=1))},
    ]
    try:
        raw = llm.chat(messages, task="codegen", timeout_seconds=90, num_predict=3000,
                       temperature=0.2, json_format=True)
    except Exception as exc:  # noqa: BLE001 - a failed review keeps the original story
        logger.warning(f"StoryReview: call failed: {exc}")
        return story, []
    match = re.search(r"\{.*\}", raw or "", re.DOTALL)
    if not match:
        return story, []
    try:
        data = json.loads(match.group(0))
    except json.JSONDecodeError:
        return story, []
    if not isinstance(data, dict):
        return story, []
    if str(data.get("verdict", "")).lower() == "pass":
        logger.info(f"StoryReview: pass ({str(data.get('notes', ''))[:120]})")
        return story, []
    problems = [str(p)[:200] for p in (data.get("problems") or []) if p][:8]
    revised = data.get("story")
    if not isinstance(revised, dict):
        return story, problems
    parsed = parse(json.dumps(revised))
    if parsed is None or len(parsed["acts"]) < len(story["acts"]) - 1:
        logger.info("StoryReview: revision unusable, keeping the original storyboard")
        return story, problems
    for key in ("question", "question_type", "method"):
        parsed[key] = parsed.get(key) or story.get(key, "")
    parsed["question_type"], parsed["method"] = story["question_type"], story["method"]
    parsed["title"] = parsed["title"] or story["title"]
    logger.info(f"StoryReview: revised storyboard accepted; problems: {problems}")
    return parsed, problems
