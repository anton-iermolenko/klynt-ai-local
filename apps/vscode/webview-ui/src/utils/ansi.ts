const ANSI_SEQUENCE_PATTERN =
	/[\u001b](?:\[[0-?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001b\\)|[@-Z\\^_`])/g

/** Strip terminal escape sequences before rendering captured command output. */
export function stripAnsi(text: string): string {
	return text.replace(ANSI_SEQUENCE_PATTERN, "")
}
