import type { CompactionRetryPromptState as CoreState } from "@cline/core"
import { CompactionRetryPromptState } from "@shared/proto/cline/state"

export function toCompactionRetryPromptProto(state: CoreState): CompactionRetryPromptState {
	return CompactionRetryPromptState.create({
		engine: state.engine,
		enabled: state.enabled,
		path: state.path,
		exists: state.exists,
		bytes: state.bytes,
		modifiedMs: state.modifiedMs !== undefined ? Math.floor(state.modifiedMs) : undefined,
		source: state.source,
		fallbackReason: state.fallbackReason,
		usingBuiltin: state.usingBuiltin,
	})
}
