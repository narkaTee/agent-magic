import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type AgentConfig, discoverAgents } from "./agents.js";
import { formatDetailedAgentList, namedTool } from "./named.js";
import { SUBAGENT_CHILD_ENV } from "./runner.js";
import { scoutTool } from "./scout.js";

export default function (pi: ExtensionAPI) {
	if (process.env[SUBAGENT_CHILD_ENV] === "1") return;
	pi.registerTool(scoutTool);

	let agents: AgentConfig[] = [];
	pi.on("session_start", (_event, ctx) => {
		// Snapshot the trusted session's roster so the tool description and execution agree.
		agents = discoverAgents(ctx.cwd, ctx.isProjectTrusted());
		if (agents.length > 0) pi.registerTool(namedTool(agents));
	});

	pi.registerCommand("subagents", {
		description: "List delegation tools and configured agents",
		handler: async (_args, ctx) => {
			ctx.ui.notify(
				`Scout: ${scoutTool.description}\n\nNamed subagents:\n${formatDetailedAgentList(agents) || "none"}\n\nUse /reload after changing agent definitions.`,
				"info",
			);
		},
	});
}
