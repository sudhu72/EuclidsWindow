# Euclid's Window as an MCP server

`backend/mcp_server.py` exposes the running app to any MCP client (Claude
Code, Claude desktop, Codex) over stdio, the way the Heptabase plugin exposes
a knowledge base. It is a thin client over the HTTP API, so start the app
first (`docker compose up -d`, http://localhost:8010) or set `EUCLID_URL`.

## Register

Claude Code reads the repo's `.mcp.json` automatically when you open this
folder; approve the server when prompted, then `/mcp` shows it connected.
Elsewhere, run `make mcp` or:

```
pip install "mcp>=2"
EUCLID_URL=http://localhost:8010 python backend/mcp_server.py
```

Set `EUCLID_TOKEN` to a logged-in user's bearer token to work in that user's
Notebook instead of the anonymous one.

## Tools

| Tool | What it does |
| --- | --- |
| `search_library(query, k)` | nearest passages from the reference library |
| `concept(query, hops)` | resolve text to a concept-graph node and its neighbours |
| `ask_tutor(question, level, session_id, response_mode)` | the grounded tutor |
| `probe(topic, level)` / `assess_probes(...)` | audience probes, then a level + prior-knowledge block |
| `build_lesson(topic, level, prior_knowledge)` | outline + every scene (slow) |
| `polya_start(problem, level, difficulty)` | open a Polya problem-solving session |
| `distill_card(answer, question, topic)` | condense an explanation into one claim + evidence |
| `create_card`, `list_cards`, `update_card`, `notebook_board` | the Notebook |
| `render_story(topic, context, level, narrate, wait_seconds)` | start a narrated story video |
| `story_status(id, wait_seconds)` / `story_outline(id)` | poll a job; read its storyboard and act timings |
| `revise_story_act(id, feedback, act_index, time_seconds)` | "I lost the thread here": redo one act |

Resource `euclid://notebook` returns the Notebook as text.

## A typical agent session

1. `probe("why negative times negative is positive")`, show the three
   questions, `assess_probes(...)` with the answers.
2. `build_lesson(topic, level=<assessed>, prior_knowledge=<from assess>)`.
3. For each scene the learner found useful, `distill_card` then `create_card`.
4. `render_story(topic, context=<a scene's narration>)`, `story_status(id, wait_seconds=600)`.
5. When the learner says where they lost the thread, `revise_story_act(id, feedback, time_seconds=...)`.
