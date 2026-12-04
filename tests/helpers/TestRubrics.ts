import type { Rubric } from "../../src/model/DomainTypes";

/**
 * Creates a single-criterion rubric fixture for integration tests.
 *
 * @returns simple single-criterion Rubric
 */
export function createSimpleTestRubric(): Rubric {
  return {
    id: "test-simple",
    name: "Test Simple",
    description: "Single criterion rubric fixture",
    criteria: [
      {
        id: "criterion-1",
        category: "General",
        name: "Overall Quality",
        description: "Evaluate completeness and execution quality.",
        notes: "",
        maxScore: 100,
        minScore: 0,
        quickScores: [0, 50, 75, 100],
      },
    ],
  };
}

/**
 * Creates a multi-criterion rubric fixture including open-ended negative penalties.
 *
 * @returns rubric fixture with positive and open-ended penalty criteria
 */
export function createPenaltyTestRubric(): Rubric {
  return {
    id: "test-penalty",
    name: "Test Penalty",
    description: "Rubric fixture with bounded and open-ended penalty criteria",
    criteria: [
      {
        id: "crit-quality",
        category: "Core",
        name: "Quality",
        description: "Core deliverable quality.",
        notes: "",
        maxScore: 100,
        minScore: 0,
        quickScores: [0, 50, 100],
      },
      {
        id: "crit-deduction",
        category: "Penalties",
        name: "Open Deduction",
        description: "Discretionary deduction.",
        notes: "",
        maxScore: 0,
        minScore: null,
        quickScores: [-20, -10, 0],
      },
    ],
  };
}

/**
 * Creates a five-criterion rubric fixture for Excel export tests.
 *
 * @returns multi-criterion Rubric fixture
 */
export function createMultiCriteriaTestRubric(): Rubric {
  return {
    id: "test-multi",
    name: "Test Multi Criteria",
    description: "Five-criterion rubric fixture",
    criteria: [
      {
        id: "hack-problem",
        category: "Product",
        name: "Problem Fit",
        description: "Clarity of target problem.",
        notes: "",
        maxScore: 25,
        minScore: 0,
        quickScores: [0, 15, 25],
      },
      {
        id: "hack-tech",
        category: "Engineering",
        name: "Technical Execution",
        description: "Architecture and reliability.",
        notes: "",
        maxScore: 30,
        minScore: 0,
        quickScores: [0, 15, 30],
      },
      {
        id: "hack-innovation",
        category: "Product",
        name: "Originality",
        description: "Novelty of approach.",
        notes: "",
        maxScore: 20,
        minScore: 0,
        quickScores: [0, 10, 20],
      },
      {
        id: "hack-ux",
        category: "Design",
        name: "Usability",
        description: "Interface clarity.",
        notes: "",
        maxScore: 15,
        minScore: 0,
        quickScores: [0, 8, 15],
      },
      {
        id: "hack-pitch",
        category: "Presentation",
        name: "Demo",
        description: "Walkthrough clarity.",
        notes: "",
        maxScore: 10,
        minScore: 0,
        quickScores: [0, 5, 10],
      },
    ],
  };
}
