# Teach then Practice (local LearnHarness plugin)

This plugin applies a Socratic method to LearnHarness lessons. It grades each concept you learn, schedules spaced reviews, and hands each finished lesson on to practice. The method comes from the socratic-tutor skill.

## Turn it on

Go to **Settings → Community plugins**, click **Refresh**, and enable **Teach then Practice**. Its settings page has two options:
- **Teaching style:** Socratic (the default), or the app's own teaching with only the grading added.
- **Ask me to write notes:** on or off.

## How a lesson runs (Socratic style)

LearnHarness still probes what you know, plans the topics and checks every step. The plugin changes how each step reaches you:

1. **You predict before you are told.** When a step can be derived from what you already know, the teacher asks you to predict or derive it first, and states it only after you try.
2. **Hints come one rung at a time:** first a nudge question, then a pointer to the exact source in your library, then the first step of the derivation, then one worked step, after which the next step is handed back to you.
3. **Analogies have limits.** When something stalls, the teacher offers an analogy from computing and asks where it breaks.
4. **You explain each topic in your own words**, optionally in the Notebook. The teacher then grades the concept 0–3 and records any misconception that is likely to recur.
5. **Each topic ends with a connection question:** where does this show up in an earlier lesson, your exam or your thesis?
6. **The lesson ends with a handoff.** After the final topic, the teacher points you to **Practice this lesson** (Ctrl+Shift+P). That button copies a brief; paste it into a new Practice session.

## Practice and review

- A practice session loads the lesson with `lesson_material`, then opens with up to two concepts that are due for review, asked cold.
- It mixes concepts and problem types instead of drilling one at a time, and ends with one problem where you defend a result against a sceptical examiner.
- Every concluded problem is graded. Grades set the next review date:

| Grade | Meaning | Next review |
| --- | --- | --- |
| 0 | Couldn't start, even with hints | Tomorrow |
| 1 | Needed heavy hints | 2 days |
| 2 | Alone, with slips | 5 days |
| 3 | Alone and correct | 14 days, then doubling with each further 3, up to 60 days |

- **Learning record** (in the sidebar) shows each concept's grade, its grade history, the hints it needed and its next review date, plus the misconceptions to watch.
- The record is stored in `tutor/learner-record.json` in the learning-data folder, so it syncs with The Learning Space.

## Files

- `src/backend.cjs`: the teacher and practice instructions; the tools `tutor_record`, `tutor_reviews` and `lesson_material`; and the learner record.
- `src/main.js`: the handoff button, the Learning record view and the settings page.
- `build.mjs`: run `node build.mjs`, then restart the app.

## Limits

This plugin adds instructions alongside the app's own teaching method; it can't replace it. API v1 doesn't let a plugin create a session, so the paste step is manual.

## License

MIT, see [LICENSE](LICENSE).
