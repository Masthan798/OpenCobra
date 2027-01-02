import type { CliSettings } from "@opencobra/config";
import type { SelectableModel } from "../commands/models-cmd.js";

export type AgentMode = "Build" | "Plan";
export type TuiTheme = "dark" | "midnight" | "emerald";

export interface TuiEntry {
  kind: "user" | "assistant" | "tool" | "error" | "info";
  text: string;
  meta?: string;
}

export interface TuiTabSummary {
  id: string;
  title: string;
  isActive: boolean;
  isWorking: boolean;
}

export interface TabHitbox {
  index: number;
  row: number;
  endRow: number;
  startCol: number;
  endCol: number;
  closeCol: number;
}

export interface TuiState {
  mode: AgentMode;
  theme?: TuiTheme;
  sessionTitle: string;
  tabs?: TuiTabSummary[];
  input: string;
  cursorPos: number;
  entries: TuiEntry[];
  streamingText: string;
  isStreaming: boolean;
  spinnerFrame?: number;
  showSidebar: boolean;
  scrollOffset: number;
  selection?:
    | {
        startCol: number;
        startRow: number;
        endCol: number;
        endRow: number;
      }
    | undefined;
  tokensIn: number;
  tokensOut: number;
  tokensCached?: number;
  modifiedFiles: string[];
  slashSelected: number;
  pendingApproval?:
    | {
        toolName: string;
        riskLevel: string;
        reason: string;
        detail: string;
        selected?: 0 | 1 | 2;
        resolve: (decision: "once" | "always" | "deny") => void;
      }
    | undefined;
  overlay?:
    | { type: "commands"; selected: number }
    | {
        type: "models";
        items: SelectableModel[];
        selected: number;
        query: string;
        loading: boolean;
        error?: string;
      }
    | {
        type: "sessions";
        items: Array<{ id: string; title: string; model: string; messageCount: number }>;
        selected: number;
        loading: boolean;
        error?: string;
      }
    | {
        type: "skills";
        items: Array<{ name: string; description: string; file: string }>;
        selected: number;
        query: string;
      }
    | {
        type: "settings";
        selected: number;
        query: string;
      }
    | undefined;
  settings?: CliSettings;
}
