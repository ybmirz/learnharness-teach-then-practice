// Teach then Practice (frontend):
// - "Practice this lesson" top-bar button on teaching sessions (copies a practice brief).
// - "Learning record" view: grades, spaced reviews due and misconceptions.
// - Settings: teaching style (Socratic or the app's default) and the notebook prompt.

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
const ICON_RECORD = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/></svg>';
const RUNGS = ["no hints", "nudge", "source pointer", "first step", "worked step"];

function h(tag, props, ...children) {
	const el = document.createElement(tag);
	for (const [k, v] of Object.entries(props || {})) {
		if (k === "class") el.className = v; else if (k === "text") el.textContent = v; else el.setAttribute(k, v);
	}
	for (const c of children.flat()) if (c != null) el.append(c);
	return el;
}

export function activate(ctx) {
	let toastEl = null, toastTimer = 0;
	function toast(text, isError) {
		if (!toastEl) {
			toastEl = h("div", { class: "ttp-toast", role: "status" });
			document.body.appendChild(toastEl);
		}
		toastEl.textContent = text;
		toastEl.classList.toggle("ttp-error", !!isError);
		toastEl.hidden = false;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => { if (toastEl) toastEl.hidden = true; }, 9000);
	}

	// ---------- practice handoff ----------
	ctx.registerAction({
		id: "practice-lesson",
		name: "Practice this lesson",
		icon: ICON,
		shortcut: { scope: "app", defaultBinding: "mod+shift+p" },
		disabled: (c) => !(c.surface === "session" && c.kind === "teaching"),
		run: async (c) => {
			if (c.surface !== "session" || c.kind !== "teaching") { toast("Open a teaching session first.", true); return; }
			let res;
			try { res = await ctx.call("handoff", { sessionId: c.sessionId }); }
			catch (e) { toast(String(e && e.message || e), true); return; }
			try { await navigator.clipboard.writeText(res.brief); }
			catch { toast("Couldn't copy. Paste this into a Practice session: " + res.brief, true); return; }
			const what = res.propositions
				? `${res.propositions} proposition${res.propositions === 1 ? "" : "s"}`
				: `${res.planTopics} plan topic${res.planTopics === 1 ? "" : "s"}`;
			ctx.app.openHome();
			toast(`Practice brief copied (${what}). Switch the composer to Practice and paste it.`);
		},
	});
	ctx.placeAction({ id: "practice-lesson-top", actionId: "practice-lesson", location: "top-bar", sessions: ["teaching"] });

	// ---------- learning record view ----------
	ctx.registerView({
		id: "record",
		name: "Learning record",
		mount(container, signal) {
			const root = h("div", { class: "ttp-record" });
			container.append(root);
			async function render() {
				let r;
				try { r = await ctx.call("record.get", {}); } catch (e) { root.replaceChildren(h("p", { class: "ttp-muted", text: String(e.message || e) })); return; }
				if (signal.aborted) return;
				const avg = r.concepts.length ? (r.concepts.reduce((s, c) => s + c.grade, 0) / r.concepts.length).toFixed(1) : "–";
				const head = h("div", { class: "ttp-stats" },
					h("div", {}, h("b", { text: String(r.concepts.length) }), " concepts"),
					h("div", {}, h("b", { text: String(r.due) }), " due today"),
					h("div", {}, h("b", { text: avg }), " average grade (0–3)"));
				const intro = h("p", { class: "ttp-muted", text: "The teacher and practice agents grade each concept 0–3 and schedule its next review: 0 → tomorrow, 1 → 2 days, 2 → 5 days, 3 → 14 days, then doubling. Practice sessions open with what is due." });
				const rows = r.concepts.map((c) => h("tr", { class: c.due <= r.today ? "ttp-due" : "" },
					h("td", { text: c.name }),
					h("td", {}, h("span", { class: `ttp-grade ttp-g${c.grade}`, text: String(c.grade) })),
					h("td", { class: "ttp-spark" }, ...c.history.slice(-10).map((x) => h("i", { class: `ttp-g${x.grade}`, title: `${x.at.slice(0, 10)}: grade ${x.grade}, ${RUNGS[x.rung] || ""}` }))),
					h("td", { text: RUNGS[c.rung] || "" }),
					h("td", { text: c.due <= r.today ? "due" : c.due })));
				const table = r.concepts.length
					? h("table", { class: "ttp-table" }, h("thead", {}, h("tr", {}, ...["Concept", "Grade", "History", "Hints", "Next review"].map((t) => h("th", { text: t })))), h("tbody", {}, rows))
					: h("p", { class: "ttp-muted", text: "No concepts recorded yet. They appear after your next lesson or practice session." });
				const mis = r.misconceptions.length
					? h("ul", { class: "ttp-mis" }, r.misconceptions.map((m) => h("li", {}, h("b", { text: m.concept + ": " }), "believed “" + m.wrong + "”. Correct: “" + m.correct + "” ", h("span", { class: "ttp-muted", text: m.at.slice(0, 10) }))))
					: h("p", { class: "ttp-muted", text: "None recorded." });
				root.replaceChildren(h("h2", { text: "Learning record" }), head, intro, table, h("h3", { text: "Misconceptions to watch" }), mis);
			}
			render();
			const off = ctx.onResync(render);
			signal.addEventListener("abort", off);
		},
	});
	ctx.registerAction({ id: "open-record", name: "Learning record", icon: ICON_RECORD, run: () => ctx.app.openView("record") });
	ctx.placeAction({ id: "open-record-sidebar", actionId: "open-record", location: "sidebar" });

	// ---------- settings ----------
	const settings = ctx.registerSettings({ rows: [] });
	function publish(cfg) {
		settings.update({ rows: [
			{ key: "style", type: "dropdown", label: "Teaching style", value: cfg.style,
				description: "Socratic: the teacher asks you to predict or derive each step before stating it, uses a hint ladder, has you explain topics in your own words and grades each concept for spaced review.",
				options: [{ value: "socratic", label: "Socratic (recommended)" }, { value: "host", label: "App default, with grading only" }],
				onChange: async (value) => publish(await ctx.call("config.set", { style: value })) },
			{ key: "notesPrompt", type: "toggle", label: "Ask me to write notes", value: cfg.notesPrompt,
				description: "After each topic, the teacher asks you to jot your own summary in the Notebook.",
				onChange: async (value) => publish(await ctx.call("config.set", { notesPrompt: value })) },
		] });
	}
	ctx.call("config.get", {}).then(publish).catch(() => {});

	return () => {
		clearTimeout(toastTimer);
		toastEl?.remove();
		toastEl = null;
	};
}
