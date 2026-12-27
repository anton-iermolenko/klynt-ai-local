import { deleteCompactionRetryPrompt as deletePrompt, getCompactionRetryPromptState } from "@cline/core"
import { CompactionRetryPromptRequest, CompactionRetryPromptState } from "@shared/proto/cline/state"
import type { Controller } from ".."
import { toCompactionRetryPromptProto } from "./compactionRetryPromptProto"

export async function deleteCompactionRetryPrompt(
	_controller: Controller,
	request: CompactionRetryPromptRequest,
): Promise<CompactionRetryPromptState> {
	deletePrompt(request.engine)
	return toCompactionRetryPromptProto(getCompactionRetryPromptState(request.engine))
}
