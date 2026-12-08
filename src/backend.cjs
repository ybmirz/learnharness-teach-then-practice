"use strict";
// Teach then Practice: closes a finished teaching session with a practice handoff,
// and gives the practice agent a read-only tool that loads what a lesson covered.
// Reads learning data only through ctx.learning; writes nothing.

const MAX_PROPS = 60;
const MAX_LESSONS_LISTED = 10;

const TEACHER_TEXT = [
	"Teach-then-practice plugin (additive):",
	"Only once the session's goal understanding has been reached — the check on the final plan node has landed — close the lesson with a brief handoff instead of stopping:",
	"one or two sentences naming what the learner now holds, then tell them they can practise it now with the \"Practice this lesson\" button in the session's top bar,",
	"which copies a practice brief they paste into a new Practice session. Never pose practice problems inside this teaching session, and never give this handoff earlier in the lesson.",
].join(" ");

const PRACTICE_TEXT = [
	"Teach-then-practice plugin (additive):",
	"When the learner asks to practise a lesson or an earlier session, or their opening contains \"lesson id: chat_…\", call lesson_material before posing anything,",
	"passing that id or the lesson name they gave (no argument means their most recent teaching session).",
	"Treat what it returns — propositions with ids, reasoning chains, the lesson's plan topics and the probe's summary of the learner — as this session's material,",
	"and put proposition ids in the problem tool's target field when a problem exercises them.",
	"If it reports no match, show the learner the lesson titles it lists and ask which one.",
	"It only supplies material: your practice doctrine still decides what to pose and in what order.",
].join(" ");

function clip(text, n) {
	const s = String(text || "").replace(/\s+/g, " ").trim();
	return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

exports.activate = function activate(ctx) {
	const learning = ctx.learning;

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

	ctx.registerInstructions({ agents: ["teacher"], text: TEACHER_TEXT });
	ctx.registerInstructions({ agents: ["practice"], text: PRACTICE_TEXT });

	ctx.registerTools({
		agents: ["practice"],
		create: (context) => [{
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

	// Frontend: build the paste-in brief for the current teaching session.
	ctx.handle("handoff", async (input) => {
		const id = input && typeof input.sessionId === "string" ? input.sessionId : "";
		if (!/^chat_[A-Za-z0-9_]+$/.test(id)) throw new Error("Open a teaching session first.");
		const m = material(id);
		if (!m.found) throw new Error("That session was not found.");
		const n = m.propositions.length, reached = m.plan.filter((p) => p.reached).length;
		const brief = [
			`Practice my lesson "${m.lesson.title}" (lesson id: ${m.lesson.id}).`,
			"Load it with lesson_material first, then start posing problems.",
		].join(" ");
		return { brief, title: m.lesson.title, propositions: n, planTopics: m.plan.length, reached };
	});

};
