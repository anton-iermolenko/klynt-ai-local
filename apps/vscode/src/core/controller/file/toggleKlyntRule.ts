import {
	type RuleFrontmatterWriteResult,
	resolveRuleWriteRoots,
	setRuleDisabledInFrontmatter,
} from "@core/context/instructions/user-instructions/cline-rules"
import { getWorkspaceBasename } from "@core/workspace"
import type { ToggleKlyntRuleRequest } from "@shared/proto/klynt/file"
import { RuleScope, ToggleKlyntRules } from "@shared/proto/klynt/file"
import { Logger } from "@/shared/services/Logger"
import type { Controller } from "../index"

/**
 * Toggles a Cline rule (enable or disable)
 * @param controller The controller instance
 * @param request The toggle request
 * @returns The updated Cline rule toggles
 */
export async function toggleKlyntRule(controller: Controller, request: ToggleKlyntRuleRequest): Promise<ToggleKlyntRules> {
	const { scope, rulePath, enabled } = request

	if (!rulePath || typeof enabled !== "boolean" || scope === undefined) {
		Logger.error("toggleKlyntRule: Missing or invalid parameters", {
			rulePath,
			scope,
			enabled: typeof enabled === "boolean" ? enabled : `Invalid: ${typeof enabled}`,
		})
		throw new Error("Missing or invalid parameters for toggleKlyntRule")
	}

	// Handle the three different scopes
	switch (scope) {
		case RuleScope.GLOBAL: {
			const toggles = controller.stateManager.getGlobalSettingsKey("globalKlyntRulesToggles")
			toggles[rulePath] = enabled
			controller.stateManager.setGlobalState("globalKlyntRulesToggles", toggles)
			break
		}
		case RuleScope.LOCAL: {
			const toggles = controller.stateManager.getWorkspaceStateKey("localKlyntRulesToggles")
			toggles[rulePath] = enabled
			controller.stateManager.setWorkspaceState("localKlyntRulesToggles", toggles)
			break
		}
		case RuleScope.REMOTE: {
			const toggles = controller.stateManager.getGlobalStateKey("remoteRulesToggles")
			toggles[rulePath] = enabled
			controller.stateManager.setGlobalState("remoteRulesToggles", toggles)
			break
		}
		default:
			throw new Error(`Invalid scope: ${scope}`)
	}

	// The SDK rule loader reads the document's `disabled` frontmatter flag, not
	// the extension's toggle state, so file-backed global and workspace rules
	// are written as well. The write is confined to rule documents directly
	// inside the scope's rule roots; anything else keeps only the state toggle.
	// If a rule file cannot be written, the state toggle is reverted so the
	// panel keeps showing what the SDK will actually load.
	if (scope !== RuleScope.REMOTE) {
		let result: RuleFrontmatterWriteResult = "failed"
		try {
			const allowedRoots = await resolveRuleWriteRoots(scope === RuleScope.GLOBAL ? "global" : "local")
			result = await setRuleDisabledInFrontmatter(rulePath, enabled, allowedRoots)
		} catch (error) {
			Logger.warn(`toggleKlyntRule: could not persist frontmatter for ${rulePath}`, error)
		}
		if (result === "failed") {
			Logger.warn(`toggleKlyntRule: reverting toggle for ${rulePath}; the rule file could not be updated`)
			if (scope === RuleScope.GLOBAL) {
				const toggles = controller.stateManager.getGlobalSettingsKey("globalKlyntRulesToggles")
				toggles[rulePath] = !enabled
				controller.stateManager.setGlobalState("globalKlyntRulesToggles", toggles)
			} else {
				const toggles = controller.stateManager.getWorkspaceStateKey("localKlyntRulesToggles")
				toggles[rulePath] = !enabled
				controller.stateManager.setWorkspaceState("localKlyntRulesToggles", toggles)
			}
		}
	}

	// Track rule toggle diagnostics with current task context
	if (controller.task?.ulid) {
		// Extract just the filename for privacy (no full paths)
		const ruleFileName = getWorkspaceBasename(rulePath, "Controller.toggleKlyntRule")
		const isGlobal = scope === RuleScope.GLOBAL
	}

	// Get the current state to return in the response
	const globalToggles = controller.stateManager.getGlobalSettingsKey("globalKlyntRulesToggles")
	const localToggles = controller.stateManager.getWorkspaceStateKey("localKlyntRulesToggles")
	const remoteToggles = controller.stateManager.getGlobalStateKey("remoteRulesToggles")

	return ToggleKlyntRules.create({
		globalKlyntRulesToggles: { toggles: globalToggles },
		localKlyntRulesToggles: { toggles: localToggles },
		remoteRulesToggles: { toggles: remoteToggles },
	})
}
