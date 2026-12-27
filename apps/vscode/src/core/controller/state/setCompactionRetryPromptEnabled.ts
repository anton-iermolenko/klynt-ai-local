import { setCompactionRetryPromptEnabled as setRetryPromptEnabled } from "@cline/core"
import { CompactionRetryPromptState, CompactionRetryPromptToggleRequest } from "@shared/proto/cline/state"
import type { Controller } from ".."
import { toCompactionRetryPromptProto } from "./compactionRetryPromptProto"

export async function setCompactionRetryPromptEnabled(
	_controller: Controller,
	request: CompactionRetryPromptToggleRequest,
): Promise<CompactionRetryPromptState> {
	return toCompactionRetryPromptProto(setRetryPromptEnabled(request.engine, request.enabled))
}
