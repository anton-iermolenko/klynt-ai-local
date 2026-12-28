import * as vscode from "vscode"
import { ExtensionRegistryInfo } from "@/registry"
import { OpenKlyntSidebarPanelRequest, OpenKlyntSidebarPanelResponse } from "@/shared/proto/index.host"

export async function openKlyntSidebarPanel(_: OpenKlyntSidebarPanelRequest): Promise<OpenKlyntSidebarPanelResponse> {
	await vscode.commands.executeCommand(`${ExtensionRegistryInfo.views.Sidebar}.focus`)
	return {}
}
