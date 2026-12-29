import type { MessageWithMetadata } from "@cline/shared";
import { describe, expect, it } from "vitest";
import { ConversationStore } from "./conversation-store";

const prompt: MessageWithMetadata = {
	id: "prompt",
	role: "user",
	content: "go",
};
const error: MessageWithMetadata = {
	id: "error",
	role: "assistant",
	content: "Provider unavailable",
	metadata: { displayOnly: true, displayRole: "error" },
};
const retry: MessageWithMetadata = {
	id: "retry",
	role: "user",
	content: "retry",
};

describe("ConversationStore display-only history", () => {
	it("keeps errors between turns across repeated agent snapshots", () => {
		const store = new ConversationStore([prompt, error, retry]);
		store.replaceMessages([prompt, retry]);
		store.replaceMessages([prompt, retry]);
		expect(store.getMessages()).toEqual([prompt, error, retry]);
		store.replaceMessages(store.getMessages());
		expect(store.getMessages()).toEqual([prompt, error, retry]);
	});

	it("retains errors when compaction removes their anchor, but clears on explicit restore", () => {
		const store = new ConversationStore([prompt, error, retry]);
		store.replaceMessages([retry]);
		expect(store.getMessages()).toEqual([error, retry]);
		store.restore([prompt]);
		expect(store.getMessages()).toEqual([prompt]);
	});
});
describe("ConversationStore timestamps", () => {
	it("stamps appended messages missing ts without mutating the input", () => {
		const store = new ConversationStore();
		const message: MessageWithMetadata = {
			id: "a",
			role: "user",
			content: "go",
		};
		const before = Date.now();
		store.appendMessage(message);
		const [stored] = store.getMessages();
		expect(stored).not.toBe(message);
		expect(message.ts).toBeUndefined();
		expect(stored.ts).toBeGreaterThanOrEqual(before);
	});

	it("keeps an existing timestamp on append", () => {
		const store = new ConversationStore();
		store.appendMessage({ id: "a", role: "user", content: "go", ts: 42 });
		expect(store.getMessages()[0].ts).toBe(42);
	});

	it("stamps appendMessages entries missing ts", () => {
		const store = new ConversationStore();
		store.appendMessages([
			{ id: "a", role: "user", content: "one" },
			{ id: "b", role: "assistant", content: "two", ts: 7 },
		]);
		const [first, second] = store.getMessages();
		expect(typeof first.ts).toBe("number");
		expect(second.ts).toBe(7);
	});

	it("carries timestamps forward across agent snapshots and stamps new ids", () => {
		const store = new ConversationStore();
		store.appendMessage({ id: "a", role: "user", content: "go" });
		const { ts } = store.getMessages()[0];
		// A timestamp-less snapshot must not erase the recorded one.
		store.replaceMessages([{ id: "a", role: "user", content: "go" }]);
		expect(store.getMessages()[0].ts).toBe(ts);
		// A genuinely new message from the snapshot is stamped.
		store.replaceMessages([
			{ id: "a", role: "user", content: "go" },
			{ id: "b", role: "assistant", content: "done" },
		]);
		const stored = store.getMessages();
		expect(stored.find((m) => m.id === "a")?.ts).toBe(ts);
		expect(typeof stored.find((m) => m.id === "b")?.ts).toBe("number");
	});

	it("does not fabricate timestamps for legacy history without them", () => {
		const store = new ConversationStore();
		store.restore([{ id: "legacy", role: "user", content: "old" }]);
		store.replaceMessages([{ id: "legacy", role: "user", content: "old" }]);
		expect(store.getMessages()[0].ts).toBeUndefined();
	});
});
