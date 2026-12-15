/**
 * Centralized help tooltip copy for room configuration rules.
 */
export const RULE_HELP_TEXT = {
  judgesPerItem: "Number of independent reviews required for each submission.",
  aggregation: "How multiple judge scores combine into the final score.",
  visibility: "Blind mode hides other judges' scores until host review.",
  assignmentMode:
    "Random assigns the next available item; Manual lets judges pick.",
  passCutoff: "Minimum final score required to mark a submission as Pass.",
  totalDiffThreshold:
    "Difference between the highest and lowest judge total scores. An item reaches this warning threshold at this value.",
  criterionDiffThreshold:
    "Difference between the highest and lowest scores on one rubric criterion. An item reaches this warning threshold when any criterion does.",
  diffWarningMode:
    "Choose whether an item is flagged by its total score spread alone or by its total score or any criterion spread.",
  lockTimeoutSeconds:
    "Seconds before an inactive grading lock expires automatically.",
  heartbeatIntervalSeconds:
    "Interval in seconds for renewing an active grading lock.",
  allowRegrading: "Allow judges to edit and resubmit their own grades.",
  allowNegativeScores:
    "Allow negative criterion scores and negative total scores.",
  p2pRelays:
    "Optional comma-separated WebRTC signaling relay URLs for P2P mode.",
  iceServers:
    "JSON array of STUN or TURN servers used by P2P WebRTC connections.",
} as const;

/**
 * Suffix appended in room settings for fields locked after room creation.
 */
export const LOCKED_RULE_SUFFIX = " This is set when the room is created.";
