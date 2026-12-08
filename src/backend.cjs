"use strict";
// Teach then Practice: closes a finished teaching session with a practice handoff,
// and gives the practice agent a read-only tool that loads what a lesson covered.
// Reads learning data only through ctx.learning; writes nothing.

const MAX_PROPS = 60;
const MAX_LESSONS_LISTED = 10;

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

const DAY = 86400000;

// Socratic layer for the teacher. It keeps the host method (probe, minimal plan,
// one reasoning step at a time with a check) and changes how each step lands.
const SOCRATIC_TEACHER = [
	"Socratic layer (Teach then Practice plugin). Keep your method — probe, minimal plan, one reasoning step at a time, a check after each step — and change how steps are delivered:",
	"1. Elicit before asserting. When a step can be derived from what the learner already holds, first ask them to predict or derive it (one question, through your question tool) and state it only after their attempt. Foundations that cannot be derived are stated plainly.",
	"2. Hint ladder when an answer is wrong or they are stuck, one rung at a time: (1) a nudge question; (2) a pointer to the exact source — a file in their notes library, a page or an equation; (3) the first step of the derivation; (4) one worked step, then hand the next step back. Never skip rungs, and remember the highest rung used.",
	"3. When a concept stalls, offer an analogy from what they know (the learner has a computer-science background), then ask where the analogy breaks.",
	"4. When a plan topic lands, ask the learner to say it in their own words in two or three sentences{{NOTES}}. Then call tutor_record with the concept, a grade from 0 to 3 and the highest hint rung used; include a misconception (what they believed and the correct statement) if the error is likely to recur. Grades: 0 could not start even with hints; 1 got there with rung 3–4; 2 alone with slips or a missing factor; 3 alone and correct, could explain it to a sceptical examiner.",
	"5. Close each plan topic with one connection question: where does this enter a previous lesson, their exam or their thesis?",
	"6. Never lecture more than about eight lines at a time, ask one question per message, and never answer your own question.",
	"7. Only once the check on the final plan topic has landed, close the lesson with a handoff: one or two sentences naming what the learner now holds, then tell them to press \"Practice this lesson\" in the session's top bar, which copies a brief they paste into a new Practice session. Never pose practice problems inside a teaching session.",
].join("\n");

const PLAIN_TEACHER = [
	"Teach-then-practice plugin (additive): when a plan topic lands, call tutor_record with the concept, a grade 0–3 and the highest hint level used, so the learner's review schedule stays current.",
	"Only once the check on the final plan topic has landed, close with a brief handoff naming what the learner now holds and pointing them to the \"Practice this lesson\" button in the top bar. Never pose practice problems in this teaching session.",
].join(" ");

const PRACTICE_TEXT = [
	"Teach-then-practice plugin, retrieval-practice layer (additive):",
	"1. Material: when the learner asks to practise a lesson or an earlier session, or their opening contains \"lesson id: chat_…\", call lesson_material first (with that id or the lesson name; no argument means their most recent teaching session). Use its proposition ids as problem targets. If it reports no match, show the lesson titles it lists and ask which one.",
	"2. Spaced review: also call tutor_reviews at the start. Open with up to two due concepts asked cold as problems, before the new material.",
	"3. Interleave: alternate between concepts and problem modes rather than finishing one concept before the next.",
	"4. After you conclude each problem, call tutor_record with the concept, a grade 0–3 (0 could not start; 1 needed heavy hints; 2 alone with slips; 3 alone and correct) and the hint level you gave; record a recurring misconception with its correct statement.",
	"5. Near the end, pose one composition problem in which the learner must defend a result against a sceptical examiner's objection.",
	"Your practice doctrine still governs how each problem is posed and assessed.",
].join("\n");

function clip(text, n) {
	const s = String(text || "").replace(/\s+/g, " ").trim();
	return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

exports.activate = function activate(ctx) {
	const learning = ctx.learning;
	const configFile = path.join(ctx.dataDirectory, "config.json");
	// Kept in the learning-data folder so it syncs with The Learning Space.
	const recordFile = path.join(learning.directory, "tutor", "learner-record.json");

	// ---------- config ----------
	function loadConfig() {
		try {
			const c = JSON.parse(fs.readFileSync(configFile, "utf8"));
			return { style: c.style === "host" ? "host" : "socratic", notesPrompt: c.notesPrompt !== false };
		} catch { return { style: "socratic", notesPrompt: true }; }
	}
	async function writeJson(file, value) {
		await fsp.mkdir(path.dirname(file), { recursive: true });
		const tmp = file + ".tmp-" + process.pid;
		await fsp.writeFile(tmp, JSON.stringify(value, null, "\t"));
		await fsp.rename(tmp, file);
	}

	// ---------- learner record (grades, spaced review, misconceptions) ----------
	function loadRecord() {
		try {
			const r = JSON.parse(fs.readFileSync(recordFile, "utf8"));
			if (r && r.version === 1) return r;
		} catch { /* new record */ }
		return { version: 1, concepts: {}, misconceptions: [] };
	}
	const keyOf = (name) => String(name).toLowerCase().replace(/\s+/g, " ").trim();
	// Intervals from the socratic-tutor rubric: 0→1 day, 1→2, 2→5, 3→14 then doubling (cap 60).
	function nextInterval(grade, prev) {
		if (grade <= 0) return 1;
		if (grade === 1) return 2;
		if (grade === 2) return 5;
		return prev && prev.grade === 3 ? Math.min(60, Math.max(14, prev.interval * 2)) : 14;
	}
	let writing = Promise.resolve();
	function record(entry, chatId) {
		const job = writing.then(async () => {
			const r = loadRecord();
			const key = keyOf(entry.concept);
			const prev = r.concepts[key];
			const interval = nextInterval(entry.grade, prev);
			const now = Date.now();
			const item = {
				name: prev ? prev.name : String(entry.concept).trim(),
				grade: entry.grade,
				rung: entry.rung ?? 0,
				interval,
				due: new Date(now + interval * DAY).toISOString().slice(0, 10),
				lastAt: new Date(now).toISOString(),
				lessons: [...new Set([...(prev ? prev.lessons : []), chatId])].slice(-20),
				history: [...(prev ? prev.history : []), { at: new Date(now).toISOString(), grade: entry.grade, rung: entry.rung ?? 0, chatId }].slice(-30),
			};
			r.concepts[key] = item;
			if (entry.misconception && entry.misconception.wrong && entry.misconception.correct) {
				r.misconceptions.push({ at: item.lastAt, concept: item.name, wrong: String(entry.misconception.wrong).slice(0, 500), correct: String(entry.misconception.correct).slice(0, 500), chatId });
				r.misconceptions = r.misconceptions.slice(-200);
			}
			await writeJson(recordFile, r);
			return item;
		});
		writing = job.catch(() => {});
		return job;
	}
	function dueList(limit) {
		const today = new Date().toISOString().slice(0, 10);
		return Object.values(loadRecord().concepts)
			.filter((c) => c.due <= today)
			.sort((a, b) => a.due.localeCompare(b.due) || a.grade - b.grade)
			.slice(0, limit);
	}

	function teachingSessions() {
		return learning.listSessions()
			.filter((s) => s.kind !== "practice")
			.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
	}

	function resolveLesson(query) {
		const lessons = teachingSessions();
		const q = typeof query === "string" ? query.trim() : "";
		if (!q) return { lesson: lessons[0] || null, lessons };
		const exact = lessons.find((s) => s.id === q);
		if (exact) return { lesson: exact, lessons };
		const lower = q.toLowerCase();
		const byTitle = lessons.find((s) => String(s.title || "").toLowerCase().includes(lower));
		return { lesson: byTitle || null, lessons };
	}

	// Plan nodes the teacher reached: any tool call whose arguments carry a plan-node id.
	function reachedPlanNodes(record, planIds) {
		const reached = new Set();
		for (const m of record.messages || []) {
			if (!Array.isArray(m.content)) continue;
			for (const c of m.content) {
				if (!c || c.type !== "toolCall" || !c.arguments || typeof c.arguments !== "object") continue;
				for (const key of ["node", "nodeId", "planNode"]) {
					const v = c.arguments[key];
					if (typeof v === "string" && planIds.has(v)) reached.add(v);
				}
			}
		}
		return reached;
	}

	function probeSummary(record) {
		for (const m of record.messages || []) {
			if (!Array.isArray(m.content)) continue;
			for (const c of m.content) {
				if (c && c.type === "toolCall" && c.name === "probe_done") {
					const a = c.arguments && c.arguments.assessment;
					if (a && typeof a.summary === "string") return a.summary;
				}
			}
		}
		return "";
	}

	function material(query) {
		const { lesson, lessons } = resolveLesson(query);
		if (!lesson) {
			return { found: false, query: query || "", lessons: lessons.slice(0, MAX_LESSONS_LISTED).map((s) => ({ id: s.id, title: s.title, updatedAt: s.updatedAt })) };
		}
		const record = learning.getSession(lesson.id);
		const graph = learning.graph();
		const touched = new Set();
		for (const [nodeId, chats] of Object.entries(graph.nodeSessions || {})) {
			if (Array.isArray(chats) && chats.includes(lesson.id)) touched.add(nodeId);
		}
		// One entry per id (the last one wins), in case a projection repeats ids.
		const all = [...new Map((graph.propositions || graph.nodes || []).map((n) => [n.id, n])).values()];
		for (const n of all) {
			if ((n.provenance || []).some((p) => p && p.chatId === lesson.id)) touched.add(n.id);
		}
		const byId = new Map(all.map((n) => [n.id, n]));
		const propositions = all
			.filter((n) => touched.has(n.id))
			.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
			.slice(0, MAX_PROPS)
			.map((n) => ({ id: n.id, name: n.name, statement: clip(n.statement, 400) }));
		const chains = (graph.chains || [])
			.filter((c) => touched.has(c.conclusion) || (c.provenance || []).some((p) => p && p.chatId === lesson.id))
			.slice(0, 40)
			.map((c) => ({ premises: c.premises.map((id) => (byId.get(id) || { name: id }).name), conclusion: (byId.get(c.conclusion) || { name: c.conclusion }).name }));
		const planNodes = (record && record.tree && Array.isArray(record.tree.nodes)) ? record.tree.nodes : [];
		const reached = record ? reachedPlanNodes(record, new Set(planNodes.map((n) => n.id))) : new Set();
		return {
			found: true,
			lesson: { id: lesson.id, title: lesson.title, phase: lesson.phase, updatedAt: lesson.updatedAt },
			plan: planNodes.map((n) => ({ id: n.id, title: n.title, reached: reached.has(n.id) })),
			learnerAtStart: clip(record ? probeSummary(record) : "", 1200),
			propositions,
			chains,
		};
	}

	function formatForModel(m) {
		if (!m.found) {
			const list = m.lessons.map((s) => `- ${s.title} (lesson id: ${s.id})`).join("\n") || "(no teaching sessions yet)";
			return `No teaching session matched "${m.query}". Recent lessons:\n${list}`;
		}
		const lines = [`Lesson: ${m.lesson.title} (lesson id: ${m.lesson.id}, phase reached: ${m.lesson.phase})`];
		if (m.plan.length) {
			const anyReached = m.plan.some((p) => p.reached);
			lines.push("", "Plan topics" + (anyReached ? " (✓ = taught with a check):" : ":"));
			for (const p of m.plan) lines.push(`- ${anyReached ? (p.reached ? "✓ " : "· ") : ""}${p.title}`);
		}
		if (m.learnerAtStart) lines.push("", "Learner at the start (probe summary): " + m.learnerAtStart);
		if (m.propositions.length) {
			lines.push("", `Propositions this lesson added to the map (${m.propositions.length}; use these ids as problem targets):`);
			for (const p of m.propositions) lines.push(`- [${p.id}] ${p.name}: ${p.statement}`);
		} else {
			lines.push("", "This lesson has not added propositions to the map yet, so pose from the plan topics and the lesson transcript's content, without targets.");
		}
		if (m.chains.length) {
			lines.push("", "Reasoning chains:");
			for (const c of m.chains) lines.push(`- ${c.premises.join(" + ")} ⇒ ${c.conclusion}`);
		}
		return lines.join("\n");
	}

	// Instructions follow the learner's chosen style; re-registered when it changes.
	let unregisterTeacher = null;
	function applyInstructions() {
		const cfg = loadConfig();
		if (unregisterTeacher) unregisterTeacher();
		const notes = cfg.notesPrompt ? ", and to jot that summary in their notebook (the Notebook plugin, if they use it)" : "";
		unregisterTeacher = ctx.registerInstructions({ agents: ["teacher"], text: cfg.style === "socratic" ? SOCRATIC_TEACHER.replace("{{NOTES}}", notes) : PLAIN_TEACHER });
	}
	applyInstructions();
	ctx.registerInstructions({ agents: ["practice"], text: PRACTICE_TEXT });

	const recordTool = (context) => ({
		name: "tutor_record",
		label: "Learning record",
		description: "Record how well the learner holds one concept (grade 0–3 and the highest hint rung used, 0 = none … 4 = worked step), optionally with a misconception likely to recur. Schedules the concept's next spaced review. Call once per concept when a plan topic lands or a practice problem concludes.",
		parameters: {
			type: "object",
			properties: {
				concept: { type: "string", minLength: 2, maxLength: 120, description: "Short stable name of the concept, e.g. \"Cyclic coordinates and conserved momentum\"" },
				grade: { type: "integer", minimum: 0, maximum: 3 },
				rung: { type: "integer", minimum: 0, maximum: 4 },
				misconception: {
					type: "object",
					properties: { wrong: { type: "string", maxLength: 500 }, correct: { type: "string", maxLength: 500 } },
					required: ["wrong", "correct"], additionalProperties: false,
				},
			},
			required: ["concept", "grade"], additionalProperties: false,
		},
		execute: async (_id, input, signal) => {
			if ((signal && signal.aborted) || ctx.signal.aborted) throw new Error("Cancelled");
			const item = await record(input, context.chatId);
			return { content: [{ type: "text", text: `Recorded "${item.name}": grade ${item.grade}, next review ${item.due} (in ${item.interval} day${item.interval === 1 ? "" : "s"}).` }], details: item };
		},
	});
	const reviewsTool = () => ({
		name: "tutor_reviews",
		label: "Reviews due",
		description: "List concepts whose spaced review is due today or overdue (with last grade), plus the learner's recent misconceptions. Read-only.",
		parameters: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 20 } }, additionalProperties: false },
		execute: async (_id, input, signal) => {
			if ((signal && signal.aborted) || ctx.signal.aborted) throw new Error("Cancelled");
			const due = dueList((input && input.limit) || 8);
			const mis = loadRecord().misconceptions.slice(-5);
			const lines = due.length ? due.map((c) => `- ${c.name} (last grade ${c.grade}, due ${c.due})`) : ["(nothing due)"];
			if (mis.length) lines.push("", "Recent misconceptions:", ...mis.map((m) => `- ${m.concept}: believed "${m.wrong}"; correct: "${m.correct}"`));
			return { content: [{ type: "text", text: "Due for review:\n" + lines.join("\n") }], details: { due: due.length } };
		},
	});

	ctx.registerTools({ agents: ["teacher"], create: (context) => [recordTool(context)] });

	ctx.registerTools({
		agents: ["practice"],
		create: (context) => [recordTool(context), reviewsTool(), {
			name: "lesson_material",
			label: "Lesson material",
			description: "Load what a teaching session covered (plan topics, probe summary, propositions with ids, reasoning chains) so practice can be posed from it. Read-only. Pass a lesson id (chat_…) or part of its title; omit to use the most recent teaching session.",
			parameters: {
				type: "object",
				properties: { lesson: { type: "string", maxLength: 200, description: "Lesson id (chat_…) or part of the lesson title. Omit for the most recent teaching session." } },
				additionalProperties: false,
			},
			execute: async (_id, input, signal) => {
				if ((signal && signal.aborted) || ctx.signal.aborted) throw new Error("Cancelled");
				const m = material(input && input.lesson);
				return {
					content: [{ type: "text", text: formatForModel(m) }],
					details: { found: m.found, lessonId: m.found ? m.lesson.id : null, propositions: m.found ? m.propositions.length : 0, chatId: context.chatId },
				};
			},
		}],
	});

	ctx.handle("config.get", () => loadConfig());
	ctx.handle("config.set", async (input) => {
		const cur = loadConfig();
		const next = {
			style: input && (input.style === "host" || input.style === "socratic") ? input.style : cur.style,
			notesPrompt: input && typeof input.notesPrompt === "boolean" ? input.notesPrompt : cur.notesPrompt,
		};
		await writeJson(configFile, next);
		applyInstructions();
		return next;
	});
	ctx.handle("record.get", () => {
		const r = loadRecord();
		const today = new Date().toISOString().slice(0, 10);
		const concepts = Object.values(r.concepts).sort((a, b) => a.due.localeCompare(b.due)).slice(0, 500);
		return { today, concepts, due: concepts.filter((c) => c.due <= today).length, misconceptions: r.misconceptions.slice(-50).reverse() };
	});

	// Frontend: build the paste-in brief for the current teaching session.
	ctx.handle("handoff", async (input) => {
		const id = input && typeof input.sessionId === "string" ? input.sessionId : "";
		if (!/^chat_[A-Za-z0-9_]+$/.test(id)) throw new Error("Open a teaching session first.");
		const m = material(id);
		if (!m.found) throw new Error("That session was not found.");
		const n = m.propositions.length, reached = m.plan.filter((p) => p.reached).length;
		const brief = [
			`Practice my lesson "${m.lesson.title}" (lesson id: ${m.lesson.id}).`,
			"Load it with lesson_material and check tutor_reviews, then start with anything due.",
		].join(" ");
		return { brief, title: m.lesson.title, propositions: n, planTopics: m.plan.length, reached };
	});

};
