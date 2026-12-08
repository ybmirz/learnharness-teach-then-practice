# Teach then Practice (local plugin)

This plugin carries a finished LearnHarness lesson into a practice session.

## Turning it on

Go to **Settings → Community plugins**, click **Refresh**, and enable **Teach then Practice**.

## How to use it

When you finish a lesson, the teacher gives a short recap and points you to practice. It does this only once the check on the last plan topic has landed.

1. In the teaching session's top bar, press **Practice this lesson** (Ctrl+Shift+P). The plugin copies a one-line brief and takes you to Home.
2. Switch the composer to **Practice** and paste. The practice agent calls `lesson_material`, which loads the lesson's material:
   - plan topics, with the ones taught marked;
   - the probe summary;
   - the graph propositions with their ids;
   - the reasoning chains.

   The agent then poses problems from that material.
3. Alternatively, in any practice session, type something like "practice my Mekanal lesson".

## Files

- `src/backend.cjs` adds instructions to the teacher and practice agents, the `lesson_material` tool, and the `handoff` call. It is read-only and writes nothing.
- `src/main.js` adds the top-bar button and a short notice.
- `build.mjs` rebuilds `dist/` from `src/`. After editing, run `node build.mjs` and restart the app.

## Limits

API v1 has no way for a plugin to create a session, so the paste is a manual step. A lesson's propositions appear only after the app has extracted them from the chat into the graph. Until then, practice works from the plan topics.
