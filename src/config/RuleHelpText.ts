/**
 * Centralized help tooltip copy for room configuration rules.
 */
export const RULE_HELP_TEXT = {
  judgesPerItem:
    "Number of independent reviews required for each submission. Lowering this in Blind Mode immediately reveals items meeting the new threshold.",
  aggregation: "How multiple judge scores combine into the final score.",
  visibility: "Blind mode hides other judges' scores until host review.",
  assignmentMode:
    "Random assigns the next available item; Manual lets judges pick.",
  itemLockMode:
    "Single Judge locks an item while one judge grades it. Concurrent lets multiple judges grade the same item at the same time.",
  requireComment:
    "When required, judges must enter an overall comment or at least one criterion note before saving.",
  passCutoff: "Minimum final score required to mark a submission as Pass.",
  totalDiffThreshold:
    "Difference between the highest and lowest judge total scores. An item reaches this warning threshold at this value.",
  criterionDiffThreshold:
    "Difference between the highest and lowest scores on one rubric criterion. An item reaches this warning threshold when any criterion does.",
  diffRowHighlight:
    "Controls when submission rows receive a yellow background highlight based on score spread.",
  alertRowHighlight:
    "Controls when submission rows receive a red background highlight for disqualified or failing submissions.",
  lockTimeoutSeconds:
    "Seconds before an inactive grading lock expires automatically.",
  heartbeatIntervalSeconds:
    "Interval in seconds for renewing an active grading lock.",
  allowRegrading: "Allow judges to edit and resubmit their own grades.",
  allowNegativeScores:
    "Allow negative criterion scores and negative total scores.",
  allowBlankScores:
    "Allow judges to leave criteria blank when they only evaluate part of a submission. Requires Average aggregation.",
  p2pRelays:
    "Optional comma-separated WebRTC signaling relay URLs for P2P mode.",
  iceServers:
    "JSON array of STUN or TURN servers used by P2P WebRTC connections.",
} as const;

/**
 * Suffix appended in room settings for fields locked after room creation.
 */
export const LOCKED_RULE_SUFFIX = " This is set when the room is created.";
