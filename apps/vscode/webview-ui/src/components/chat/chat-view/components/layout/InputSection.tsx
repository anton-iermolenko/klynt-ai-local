import React from "react"
import ChatTextArea from "@/components/chat/ChatTextArea"
import { HelpDialog } from "@/components/chat/HelpDialog"
import QuotedMessagePreview from "@/components/chat/QuotedMessagePreview"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { ChatState, MessageHandlers, ScrollBehavior } from "../../types/chatTypes"

interface InputSectionProps {
	chatState: ChatState
	messageHandlers: MessageHandlers
	scrollBehavior: ScrollBehavior
	placeholderText: string
	shouldDisableFilesAndImages: boolean
	selectFilesAndImages: () => Promise<void>
}

/**
 * Input section including quoted message preview and chat text area
 */
export const InputSection: React.FC<InputSectionProps> = ({
	chatState,
	messageHandlers,
	scrollBehavior,
	placeholderText,
	shouldDisableFilesAndImages,
	selectFilesAndImages,
}) => {
	const {
		activeQuote,
		setActiveQuote,
		isTextAreaFocused,
		inputValue,
		setInputValue,
		sendingDisabled,
		selectedImages,
		setSelectedImages,
		selectedFiles,
		setSelectedFiles,
		textAreaRef,
		handleFocusChange,
		lastMessage,
		pendingResponse,
		commandNotice,
		setCommandNotice,
		helpDialogOpen,
		setHelpDialogOpen,
	} = chatState

	const { isAtBottom, scrollToBottomAuto } = scrollBehavior
	const { turnState, clineMessages = [] } = useExtensionState()
	const legacyTaskRunning =
		turnState === undefined &&
		(lastMessage?.partial === true || (lastMessage?.type === "say" && lastMessage.say === "api_req_started"))
	const allowSubmitWhileDisabled =
		turnState?.phase === "streaming" ||
		turnState?.phase === "awaiting_approval" ||
		(messageHandlers.errorRecoveryAvailable && pendingResponse === undefined && !messageHandlers.recoveryActionInFlight) ||
		legacyTaskRunning

	// The task-target panel above the composer shows what is still missing.

	// Local file paths cannot be read from a cloud sandbox. Refuse the send
	// rather than silently dropping the attachments from the request.

	// A provisioning sandbox has no session to queue a follow-up on yet; the draft stays in the composer.
	const submitDisabled =
		(sendingDisabled && !allowSubmitWhileDisabled) ||
		false

	return (
		<>
			{commandNotice && (
				<div
					className="mx-3.5 mb-1 flex items-start justify-between gap-2 rounded-xs border border-input-border bg-banner-background px-2 py-1 text-xs"
					data-testid="slash-command-notice"
					role="status">
					<span className="min-w-0">{commandNotice}</span>
					<button
						aria-label="Dismiss notice"
						className="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-xs text-description underline"
						onClick={() => setCommandNotice?.(undefined)}
						type="button">
						Dismiss
					</button>
				</div>
			)}

			{activeQuote && (
				<div style={{ marginBottom: "-12px", marginTop: "10px" }}>
					<QuotedMessagePreview
						isFocused={isTextAreaFocused}
						onDismiss={() => setActiveQuote(null)}
						text={activeQuote}
					/>
				</div>
			)}

			<ChatTextArea
				activeQuote={activeQuote}
				inputValue={inputValue}
				onFocusChange={handleFocusChange}
				onHeightChange={() => {
					if (isAtBottom) {
						scrollToBottomAuto()
					}
				}}
				onSelectFilesAndImages={selectFilesAndImages}
				onSend={() => messageHandlers.handleSendMessage(inputValue, selectedImages, selectedFiles)}
				onSlashCommand={(name) => messageHandlers.executeSlashCommand(name)}
				placeholderText={placeholderText}
				ref={textAreaRef}
				selectedFiles={selectedFiles}
				selectedImages={selectedImages}
				sendingDisabled={submitDisabled}
				setInputValue={setInputValue}
				setSelectedFiles={setSelectedFiles}
				setSelectedImages={setSelectedImages}
				shouldDisableFilesAndImages={shouldDisableFilesAndImages}
			/>
			<HelpDialog onOpenChange={(open) => setHelpDialogOpen?.(open)} open={!!helpDialogOpen} />
		</>
	)
}
