import type {
  PermissionDecision,
  SessionConfig,
  ToolCall,
  ToolRiskLevel
} from "@opencobra/protocol";

/**
 * Result of evaluating a tool call against the session permission policy.
 */
export interface PolicyEvaluation {
  decision: PermissionDecision;
  reason: string;
}

/**
 * Callback invoked when a tool call requires interactive user approval (`ask`).
 */
export type ApprovalHandler = (request: {
  requestId: string;
  toolCall: ToolCall;
  riskLevel: ToolRiskLevel;
  reason: string;
}) => Promise<boolean>;

const RISK_TO_CONFIG_KEY: Record<
  ToolRiskLevel,
  keyof SessionConfig["permissions"]
> = {
  read: "fileRead",
  write: "fileWrite",
  execute: "shell",
  network: "network"
};

/**
 * Evaluates whether a tool call should be allowed, asked, or denied.
 */
export function evaluatePermission(
  toolCall: ToolCall,
  riskLevel: ToolRiskLevel,
  permissions: SessionConfig["permissions"]
): PolicyEvaluation {
  const key = RISK_TO_CONFIG_KEY[riskLevel];
  const decision = permissions[key];

  return {
    decision,
    reason: `Tool "${toolCall.name}" (${riskLevel}) policy is "${decision}".`
  };
}
