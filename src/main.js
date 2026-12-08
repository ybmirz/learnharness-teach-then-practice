// Teach then Practice: a top-bar button on teaching sessions that copies a practice
// brief for this lesson and returns to Home, where the learner switches the composer
// to Practice and pastes it. Plugins cannot create sessions (API v1), so the paste
// is the one manual step.

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';

export function activate(ctx) {
	let toastEl = null, toastTimer = 0;
	function toast(text, isError) {
		if (!toastEl) {
			toastEl = document.createElement("div");
			toastEl.className = "ttp-toast";
			toastEl.setAttribute("role", "status");
			document.body.appendChild(toastEl);
		}
		toastEl.textContent = text;
		toastEl.classList.toggle("ttp-error", !!isError);
		toastEl.hidden = false;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => { if (toastEl) toastEl.hidden = true; }, 9000);
	}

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

	return () => {
		clearTimeout(toastTimer);
		toastEl?.remove();
		toastEl = null;
	};
}
