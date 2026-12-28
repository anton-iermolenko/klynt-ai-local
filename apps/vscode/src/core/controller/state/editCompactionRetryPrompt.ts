import { prepareCompactionRetryPromptForEdit } from "@cline/core"
import { openFile } from "@integrations/misc/open-file"
import { CompactionRetryPromptEditResult, CompactionRetryPromptRequest } from "@shared/proto/klynt/state"
import type { Controller } from ".."

export async function editCompactionRetryPrompt(
	_controller: Controller,
	request: CompactionRetryPromptRequest,
): Promise<CompactionRetryPromptEditResult> {
	const prepared = prepareCompactionRetryPromptForEdit(request.engine)
	await openFile(prepared.path)
	return CompactionRetryPromptEditResult.create({ path: prepared.path })
}
