import { describe, expect, it } from "vitest";
import {
  computeGlobalDiff,
  computeItemDiff,
  isItemDiffFlagged,
  shouldHighlightAlertRow,
  shouldHighlightDiffRow,
} from "../src/controller/DiffEngine";
import {
  aggregateScores,
  areAllCriteriaCovered,
  buildDisambiguatedJudgeLabels,
  clampCriterionScore,
  computeAggregatedItemScore,
  computeGradeTotal,
  countCoveredCriteria,
  detectCriterionBoundsChanges,
  filterSnapshotForViewer,
  filterVisibleGrades,
  hasRequiredComment,
  isPassScore,
  reconcileGradesForRubricUpdate,
  requiresGradingLockForItemsUpdate,
  requiresGradingLockForRubricUpdate,
  resolveJudgeKey,
  sanitizeCriterionComments,
  selectDisplayedReviews,
  sortGradesChronologically,
  validateGradeScores,
  validateRubricUpdate,
} from "../src/controller/ScoringEngine";
import { hashRoomPassword } from "../src/util/CryptoHelper";
import { createDefaultRoomRules } from "../src/config/DefaultRules";
import type {
  GradeRecord,
  Rubric,
  SubmissionItem,
} from "../src/model/DomainTypes";

const SYNTHETIC_RUBRIC: Rubric = {
  id: "test-rubric",
  criteria: [
    {
      id: "c1",
      category: "Core",
      name: "Structure",
      description: "Layout quality",
      notes: "",
      maxScore: 60,
      minScore: 0,
    },
    {
      id: "c2",
      category: "Core",
      name: "Clarity",
      description: "Content clarity",
      notes: "",
      maxScore: 40,
      minScore: 0,
    },
    {
      id: "c3",
      category: "Penalties",
      name: "Policy Penalty",
      description: "Open-ended deduction",
      notes: "Negative adjustment when policy violated",
      maxScore: 0,
      minScore: null,
    },
  ],
};

function makeSyntheticItem(id: string, name: string): SubmissionItem {
  return {
    id,
    name,
    email: `${id.toLowerCase()}@example.test`,
    tag: "Track A",
    externalUrl: "",
    fileReference: `${id}.pdf`,
    metadata: {},
    media: null,
  };
}

function makeGrade(
  itemId: string,
  judgeName: string,
  c1: number,
  c2: number,
  c3: number,
  allowNegative = true,
): GradeRecord {
  const scores = { c1, c2, c3 };
  return {
    id: `${itemId}:${judgeName.toLowerCase()}`,
    itemId,
    judgeName,
    scores,
    totalScore: computeGradeTotal(scores, SYNTHETIC_RUBRIC, allowNegative),
    comment: "",
    submittedAt: 1000,
    updatedAt: 1000,
  };
}

describe("ScoringEngine", () => {
  it("supports open-ended negative minScore and negative totals when enabled", () => {
    const openPenalty = SYNTHETIC_RUBRIC.criteria[2];
    expect(openPenalty).toBeDefined();
    if (openPenalty === undefined) {
      return;
    }

    expect(clampCriterionScore(-45, openPenalty)).toBe(-45);
    expect(clampCriterionScore(10, openPenalty)).toBe(0);

    const negativeTotal = computeGradeTotal(
      { c1: 10, c2: 5, c3: -45 },
      SYNTHETIC_RUBRIC,
      true,
    );
    expect(negativeTotal).toBe(-30);

    const flooredTotal = computeGradeTotal(
      { c1: 10, c2: 5, c3: -45 },
      SYNTHETIC_RUBRIC,
      false,
    );
    expect(flooredTotal).toBe(0);
  });

  it("computes average and sum aggregations accurately", () => {
    expect(aggregateScores([40, 80, 90, 100], "average")).toBe(77.5);
    expect(aggregateScores([40, 80, 90], "sum")).toBe(210);
    expect(aggregateScores([], "average")).toBeNull();
  });

  it("supports blank scores validation, 5-judge split aggregation, and blind coverage guard", () => {
    expect(() => {
      validateGradeScores({}, SYNTHETIC_RUBRIC, true, true);
    }).toThrow(/Score at least one criterion before saving/i);
    expect(() => {
      validateGradeScores({ unknown: 10 }, SYNTHETIC_RUBRIC, true, true);
    }).toThrow(/Unknown criterion score key/i);
    expect(() => {
      validateGradeScores({ c1: 0 }, SYNTHETIC_RUBRIC, false, true);
    }).not.toThrow();

    const makePartialGrade = (
      judgeName: string,
      scores: Record<string, number>,
      allowNegative = true,
    ): GradeRecord => ({
      id: `ITEM-SPLIT:${judgeName.toLowerCase()}`,
      itemId: "ITEM-SPLIT",
      judgeName,
      scores,
      totalScore: computeGradeTotal(scores, SYNTHETIC_RUBRIC, allowNegative),
      comment: "",
      submittedAt: 1000,
      updatedAt: 1000,
    });

    const partialGrades: GradeRecord[] = [
      makePartialGrade("J1", { c1: 40 }),
      makePartialGrade("J2", { c1: 50 }),
      makePartialGrade("J3", { c2: 30 }),
      makePartialGrade("J4", { c2: 20, c3: -5 }),
      makePartialGrade("J5", { c2: 25 }),
    ];

    expect(countCoveredCriteria(partialGrades, SYNTHETIC_RUBRIC)).toBe(3);
    expect(areAllCriteriaCovered(partialGrades, SYNTHETIC_RUBRIC)).toBe(true);
    expect(
      areAllCriteriaCovered(partialGrades.slice(0, 3), SYNTHETIC_RUBRIC),
    ).toBe(false);

    const rules = {
      ...createDefaultRoomRules(),
      allowBlankScores: true,
      aggregation: "average" as const,
      allowNegativeScores: true,
    };
    expect(
      computeAggregatedItemScore(partialGrades, SYNTHETIC_RUBRIC, rules),
    ).toBe(65);
    expect(computeAggregatedItemScore([], SYNTHETIC_RUBRIC, rules)).toBeNull();

    const negativeFloorResult = computeAggregatedItemScore(
      [makePartialGrade("J1", { c1: 5 }), makePartialGrade("J2", { c3: -20 })],
      SYNTHETIC_RUBRIC,
      { ...rules, allowNegativeScores: false },
    );
    expect(negativeFloorResult).toBe(0);

    const blindRules = {
      ...rules,
      judgesPerItem: 2,
      visibility: "blind" as const,
    };
    const uncoveredTwoGrades = [
      makePartialGrade("Alice", { c1: 40 }),
      makePartialGrade("Bob", { c1: 50 }),
    ];
    expect(
      filterVisibleGrades(
        uncoveredTwoGrades,
        blindRules,
        "Charlie",
        false,
        undefined,
        SYNTHETIC_RUBRIC,
      ),
    ).toHaveLength(0);
    expect(
      filterVisibleGrades(
        partialGrades,
        blindRules,
        "Charlie",
        false,
        undefined,
        SYNTHETIC_RUBRIC,
      ),
    ).toHaveLength(5);
  });

  it("enforces blind visibility until target review count is reached", () => {
    const rules = {
      ...createDefaultRoomRules(),
      judgesPerItem: 2,
      visibility: "blind" as const,
    };
    const singleGrade = [makeGrade("ITEM-1", "Alice", 50, 30, 0)];

    expect(filterVisibleGrades(singleGrade, rules, "Bob", false)).toHaveLength(
      0,
    );
    expect(
      filterVisibleGrades(singleGrade, rules, "Alice", false),
    ).toHaveLength(1);
    expect(filterVisibleGrades(singleGrade, rules, "Host", true)).toHaveLength(
      1,
    );

    const twoGrades = [
      makeGrade("ITEM-1", "Alice", 50, 30, 0),
      makeGrade("ITEM-1", "Bob", 40, 25, 0),
    ];
    expect(
      filterVisibleGrades(twoGrades, rules, "Charlie", false),
    ).toHaveLength(2);
  });

  it("evaluates pass cutoff correctly", () => {
    expect(isPassScore(50, 50)).toBe(true);
    expect(isPassScore(49.5, 50)).toBe(false);
    expect(isPassScore(null, 50)).toBeNull();
  });

  it("keeps same-name judges distinct and labels them consistently", () => {
    const first = {
      ...makeGrade("ITEM-1", "Minh", 50, 30, 0),
      id: "ITEM-1:id-a4f2",
      judgeId: "id-a4f2",
    };
    const second = {
      ...makeGrade("ITEM-1", "Minh", 40, 20, 0),
      id: "ITEM-1:id-b7c9",
      judgeId: "id-b7c9",
    };
    expect(resolveJudgeKey(first)).toBe("id-a4f2");
    expect(buildDisambiguatedJudgeLabels([first, second])).toEqual(
      new Map([
        [first.id, "Minh · a4f2"],
        [second.id, "Minh · b7c9"],
      ]),
    );
    expect(
      filterVisibleGrades(
        [first, second],
        {
          ...createDefaultRoomRules(),
          judgesPerItem: 3,
          visibility: "blind",
        },
        "Minh",
        false,
        "id-a4f2",
      ),
    ).toEqual([first]);
  });

  it("extends judge label suffixes when short identities collide", () => {
    const first = {
      ...makeGrade("ITEM-1", "Minh", 50, 30, 0),
      id: "ITEM-1:judge-a1234",
      judgeId: "judge-a1234",
    };
    const second = {
      ...makeGrade("ITEM-1", "Minh", 40, 20, 0),
      id: "ITEM-1:judge-b1234",
      judgeId: "judge-b1234",
    };
    const labels = buildDisambiguatedJudgeLabels([first, second]);
    expect(labels.get(first.id)).toBe("Minh · a1234");
    expect(labels.get(second.id)).toBe("Minh · b1234");
  });

  it("validates score bounds, allowNegativeScores, criterionComments, and requireComment", () => {
    expect(() => {
      validateGradeScores({ c1: 50, c2: 30, c3: -5 }, SYNTHETIC_RUBRIC, false);
    }).toThrow(/at least 0/i);
    expect(() => {
      validateGradeScores({ c1: 65, c2: 30, c3: 0 }, SYNTHETIC_RUBRIC, true);
    }).toThrow(/at most 60/i);
    expect(() => {
      validateGradeScores({ c1: 50, c2: 30, c3: -10 }, SYNTHETIC_RUBRIC, true);
    }).not.toThrow();

    expect(
      sanitizeCriterionComments(
        { c1: "  Clear layout  ", c2: "   " },
        SYNTHETIC_RUBRIC,
      ),
    ).toEqual({ c1: "Clear layout" });
    expect(() =>
      sanitizeCriterionComments({ unknown: "note" }, SYNTHETIC_RUBRIC),
    ).toThrow(/Unknown criterion note key/i);

    expect(hasRequiredComment("  ", undefined)).toBe(false);
    expect(hasRequiredComment("", { c1: "  " })).toBe(false);
    expect(hasRequiredComment("", { c1: "Solid" })).toBe(true);
    expect(hasRequiredComment("Good", {})).toBe(true);
  });
});

describe("DiffEngine", () => {
  it("flags criterion and total diff warnings and sorts Global Diff descending", () => {
    const rules = {
      ...createDefaultRoomRules(),
      totalDiffThreshold: 15,
      criterionDiffThreshold: 5,
    };
    const itemA = makeSyntheticItem("ITEM-A", "Project Alpha");
    const itemB = makeSyntheticItem("ITEM-B", "Project Beta");
    const itemC = makeSyntheticItem("ITEM-C", "Project Gamma");

    const grades: GradeRecord[] = [
      makeGrade("ITEM-A", "Judge1", 50, 30, 0),
      makeGrade("ITEM-A", "Judge2", 48, 28, 0),
      makeGrade("ITEM-B", "Judge1", 55, 35, 0),
      makeGrade("ITEM-B", "Judge2", 30, 20, 0),
      makeGrade("ITEM-C", "Judge1", 40, 20, 0),
    ];

    const diffB = computeItemDiff(
      itemB,
      grades.filter((grade) => grade.itemId === "ITEM-B"),
      SYNTHETIC_RUBRIC,
      rules,
    );
    expect(diffB.totalDiff).toBe(40);
    expect(diffB.maxCriterionDiff).toBe(25);
    expect(diffB.hasTotalDiffWarning).toBe(true);
    expect(diffB.hasCriterionDiffWarning).toBe(true);

    const global = computeGlobalDiff(
      [itemA, itemB, itemC],
      grades,
      SYNTHETIC_RUBRIC,
      rules,
    );
    expect(global).toHaveLength(2);
    expect(global[0]?.item.id).toBe("ITEM-B");
    expect(global[1]?.item.id).toBe("ITEM-A");

    const splitGrades: GradeRecord[] = [
      makeGrade("ITEM-A", "Judge1", 40, 25, 0),
      makeGrade("ITEM-A", "Judge2", 34, 31, 0),
    ];
    const splitDiff = computeItemDiff(
      itemA,
      splitGrades,
      SYNTHETIC_RUBRIC,
      rules,
    );
    expect(splitDiff.totalDiff).toBe(0);
    expect(splitDiff.hasTotalDiffWarning).toBe(false);
    expect(splitDiff.hasCriterionDiffWarning).toBe(true);
    expect(isItemDiffFlagged(splitDiff)).toBe(true);

    const disjointA: GradeRecord = {
      id: "ITEM-A:j1",
      itemId: "ITEM-A",
      judgeName: "J1",
      scores: { c1: 50 },
      totalScore: 50,
      comment: "",
      submittedAt: 1000,
      updatedAt: 1000,
    };
    const disjointB: GradeRecord = {
      id: "ITEM-A:j2",
      itemId: "ITEM-A",
      judgeName: "J2",
      scores: { c2: 30 },
      totalScore: 30,
      comment: "",
      submittedAt: 1000,
      updatedAt: 1000,
    };
    const disjointDiff = computeItemDiff(
      itemA,
      [disjointA, disjointB],
      SYNTHETIC_RUBRIC,
      rules,
    );
    expect(disjointDiff.totalDiff).toBeNull();
    expect(disjointDiff.hasTotalDiffWarning).toBe(false);
    expect(disjointDiff.criterionEntries[0]?.averageScore).toBe(50);
    expect(disjointDiff.criterionEntries[0]?.scoredCount).toBe(1);
    expect(disjointDiff.criterionEntries[2]?.averageScore).toBeNull();
    expect(disjointDiff.criterionEntries[2]?.scoredCount).toBe(0);

    const overlapB: GradeRecord = {
      id: "ITEM-B:j2",
      itemId: "ITEM-B",
      judgeName: "J2",
      scores: { c1: 30, c2: 25 },
      totalScore: 55,
      comment: "",
      submittedAt: 1000,
      updatedAt: 1000,
    };
    const overlapA: GradeRecord = {
      id: "ITEM-B:j1",
      itemId: "ITEM-B",
      judgeName: "J1",
      scores: { c1: 50 },
      totalScore: 50,
      comment: "",
      submittedAt: 1000,
      updatedAt: 1000,
    };
    const overlapDiff = computeItemDiff(
      itemB,
      [overlapA, overlapB],
      SYNTHETIC_RUBRIC,
      rules,
    );
    expect(overlapDiff.totalDiff).toBe(20);
    expect(overlapDiff.hasTotalDiffWarning).toBe(true);

    const sortedWithNull = computeGlobalDiff(
      [itemA, itemB],
      [disjointA, disjointB, overlapA, overlapB],
      SYNTHETIC_RUBRIC,
      rules,
    );
    expect(sortedWithNull.map((entry) => entry.item.id)).toEqual([
      "ITEM-B",
      "ITEM-A",
    ]);
  });

  it("filters Blind Mode snapshots at the transport boundary while preserving item grade counts", async () => {
    const blindRules = {
      ...createDefaultRoomRules(),
      judgesPerItem: 2,
      visibility: "blind" as const,
    };
    const itemA = makeSyntheticItem("ITEM-A", "Project Alpha");
    const itemB = makeSyntheticItem("ITEM-B", "Project Beta");
    const snapshot = {
      config: {
        roomId: "room-blind",
        title: "Blind Test",
        hostName: "Host",
        createdAt: 1000,
        rules: blindRules,
        rubric: SYNTHETIC_RUBRIC,
      },
      items: [itemA, itemB],
      grades: [
        makeGrade("ITEM-A", "Judge1", 50, 30, 0),
        makeGrade("ITEM-B", "Judge1", 40, 20, 0),
        makeGrade("ITEM-B", "Judge2", 45, 25, 0),
      ],
      locks: [],
      connectedPeers: 2,
      hostOnline: true,
    };

    const judge2View = filterSnapshotForViewer(snapshot, "Judge2", false);
    expect(judge2View.gradeCountsByItem).toEqual({
      "ITEM-A": 1,
      "ITEM-B": 2,
    });
    expect(judge2View.grades.map((grade) => grade.itemId)).toEqual([
      "ITEM-B",
      "ITEM-B",
    ]);

    const hostView = filterSnapshotForViewer(snapshot, "Host", true);
    expect(hostView.grades).toHaveLength(3);

    const hashA = await hashRoomPassword("room-1", "secret-pass");
    const hashB = await hashRoomPassword("room-2", "secret-pass");
    expect(hashA).toHaveLength(64);
    expect(hashA).not.toBe(hashB);
  });

  it("validates full rubric CRUD updates and reconciles grades with scale and clamp edge cases", () => {
    const firstCriterion = SYNTHETIC_RUBRIC.criteria[0];
    const thirdCriterion = SYNTHETIC_RUBRIC.criteria[2];
    if (firstCriterion === undefined || thirdCriterion === undefined) {
      throw new Error("Expected synthetic rubric criteria.");
    }
    const updated = validateRubricUpdate(SYNTHETIC_RUBRIC, {
      ...SYNTHETIC_RUBRIC,
      criteria: [
        {
          ...firstCriterion,
          category: "  Core  ",
          name: "  Architecture  ",
          description: "  Updated description  ",
          notes: "  Updated notes  ",
          maxScore: 100,
        },
        {
          ...thirdCriterion,
          minScore: -10,
          maxScore: 0,
        },
        {
          id: "c4-new",
          category: "Bonus",
          name: "Innovation",
          description: "",
          notes: "",
          minScore: 0,
          maxScore: 10,
        },
      ],
    });
    expect(updated.criteria[0]?.category).toBe("Core");
    expect(updated.criteria[0]?.name).toBe("Architecture");
    expect(updated.criteria).toHaveLength(3);

    expect(() =>
      validateRubricUpdate(SYNTHETIC_RUBRIC, {
        ...SYNTHETIC_RUBRIC,
        id: "other-id",
      }),
    ).toThrow(/identifier/i);

    expect(() =>
      validateRubricUpdate(SYNTHETIC_RUBRIC, {
        ...SYNTHETIC_RUBRIC,
        criteria: [],
      }),
    ).toThrow();

    expect(() =>
      validateRubricUpdate(SYNTHETIC_RUBRIC, {
        ...SYNTHETIC_RUBRIC,
        criteria: [firstCriterion, firstCriterion],
      }),
    ).toThrow(/Duplicate criterion/i);

    const sampleGrades: GradeRecord[] = [
      {
        id: "ITEM-1:judge1",
        itemId: "ITEM-1",
        judgeName: "Judge1",
        scores: { c1: 25, c2: 30, c3: -2 },
        totalScore: 53,
        comment: "Solid",
        criterionComments: { c1: "Good", c2: "Removed note" },
        submittedAt: 1000,
        updatedAt: 1000,
      },
    ];

    const changed = detectCriterionBoundsChanges(
      SYNTHETIC_RUBRIC,
      updated,
      sampleGrades,
    );
    expect(changed.map((criterion) => criterion.id)).toEqual(["c1", "c3"]);

    const scaled = reconcileGradesForRubricUpdate(
      sampleGrades,
      SYNTHETIC_RUBRIC,
      updated,
      true,
      "scale",
    );
    expect(scaled[0]?.scores).toEqual({ c1: 41.67, c3: -2 });
    expect(scaled[0]?.totalScore).toBe(39.67);
    expect(scaled[0]?.criterionComments).toEqual({ c1: "Good" });

    const clamped = reconcileGradesForRubricUpdate(
      sampleGrades,
      SYNTHETIC_RUBRIC,
      {
        ...SYNTHETIC_RUBRIC,
        criteria: SYNTHETIC_RUBRIC.criteria.map((criterion) =>
          criterion.id === "c1" ? { ...criterion, maxScore: 20 } : criterion,
        ),
      },
      true,
      "clamp",
    );
    expect(clamped[0]?.scores.c1).toBe(20);
    expect(clamped[0]?.totalScore).toBe(48);

    const zeroSpanRubric: Rubric = {
      id: "r-edge",
      criteria: [
        {
          id: "zero-span",
          category: "A",
          name: "Zero",
          description: "",
          notes: "",
          minScore: 5,
          maxScore: 5,
        },
        {
          id: "penalty",
          category: "A",
          name: "Penalty",
          description: "",
          notes: "",
          minScore: -5,
          maxScore: 0,
        },
      ],
    };
    const zeroSpanCriterion = zeroSpanRubric.criteria[0];
    const penaltyCriterion = zeroSpanRubric.criteria[1];
    if (zeroSpanCriterion === undefined || penaltyCriterion === undefined) {
      throw new Error("Expected edge criteria.");
    }
    const nextEdgeRubric: Rubric = {
      ...zeroSpanRubric,
      criteria: [
        { ...zeroSpanCriterion, minScore: 0, maxScore: 10 },
        { ...penaltyCriterion, minScore: 0, maxScore: 10 },
      ],
    };
    const edgeGrades: GradeRecord[] = [
      {
        id: "ITEM-E:j1",
        itemId: "ITEM-E",
        judgeName: "J1",
        scores: { "zero-span": 5, penalty: -3 },
        totalScore: 2,
        comment: "",
        submittedAt: 1,
        updatedAt: 1,
      },
    ];
    const edgeReconciled = reconcileGradesForRubricUpdate(
      edgeGrades,
      zeroSpanRubric,
      nextEdgeRubric,
      true,
      "scale",
    );
    expect(edgeReconciled[0]?.scores["zero-span"]).toBe(5);
    expect(edgeReconciled[0]?.scores.penalty).toBe(0);
    expect(edgeReconciled[0]?.totalScore).toBe(5);
  });

  it("preserves sum aggregation when a new criterion is added mid-session and respects allowNegativeScores during rescale", () => {
    const sumRules = {
      ...createDefaultRoomRules(),
      aggregation: "sum" as const,
      allowNegativeScores: false,
      allowBlankScores: false,
    };
    const baseRubric: Rubric = {
      id: "r-sum",
      criteria: [
        {
          id: "c1",
          category: "Core",
          name: "Code",
          description: "",
          notes: "",
          minScore: 0,
          maxScore: 10,
        },
      ],
    };
    const expandedRubric: Rubric = {
      ...baseRubric,
      criteria: [
        ...baseRubric.criteria,
        {
          id: "c2",
          category: "Core",
          name: "Docs",
          description: "",
          notes: "",
          minScore: 0,
          maxScore: 10,
        },
      ],
    };
    const existingGrades: GradeRecord[] = [
      {
        id: "ITEM-1:j1",
        itemId: "ITEM-1",
        judgeName: "Judge1",
        scores: { c1: 10 },
        totalScore: 10,
        comment: "",
        submittedAt: 1000,
        updatedAt: 1000,
      },
      {
        id: "ITEM-1:j2",
        itemId: "ITEM-1",
        judgeName: "Judge2",
        scores: { c1: 8 },
        totalScore: 8,
        comment: "",
        submittedAt: 2000,
        updatedAt: 2000,
      },
    ];

    expect(
      computeAggregatedItemScore(existingGrades, expandedRubric, sumRules),
    ).toBe(18);
    expect(
      computeAggregatedItemScore(existingGrades, expandedRubric, {
        ...sumRules,
        aggregation: "average",
      }),
    ).toBe(9);

    const negativeMinRubric: Rubric = {
      ...baseRubric,
      criteria: [
        {
          id: "c1",
          category: "Core",
          name: "Code",
          description: "",
          notes: "",
          minScore: -10,
          maxScore: 10,
        },
      ],
    };
    const zeroGrade: GradeRecord[] = [
      {
        id: "ITEM-1:j1",
        itemId: "ITEM-1",
        judgeName: "Judge1",
        scores: { c1: 0 },
        totalScore: 0,
        comment: "",
        submittedAt: 1000,
        updatedAt: 1000,
      },
    ];
    const nonNegativeReconciled = reconcileGradesForRubricUpdate(
      zeroGrade,
      baseRubric,
      negativeMinRubric,
      false,
      "scale",
    );
    expect(nonNegativeReconciled[0]?.scores.c1).toBe(0);
    expect(nonNegativeReconciled[0]?.totalScore).toBe(0);
  });

  it("enforces symmetric grading lock checks for rubric and submission mutations", () => {
    const textEdited: Rubric = {
      ...SYNTHETIC_RUBRIC,
      criteria: SYNTHETIC_RUBRIC.criteria.map((criterion) => ({
        ...criterion,
        name: `${criterion.name} (Clarified)`,
        notes: "Updated wording",
      })),
    };
    const reordered: Rubric = {
      ...SYNTHETIC_RUBRIC,
      criteria: [...SYNTHETIC_RUBRIC.criteria].reverse(),
    };
    const withAddedCriterion: Rubric = {
      ...SYNTHETIC_RUBRIC,
      criteria: [
        ...SYNTHETIC_RUBRIC.criteria,
        {
          id: "c4",
          category: "Bonus",
          name: "Innovation",
          description: "",
          notes: "",
          minScore: 0,
          maxScore: 10,
        },
      ],
    };
    const withDeletedCriterion: Rubric = {
      ...SYNTHETIC_RUBRIC,
      criteria: SYNTHETIC_RUBRIC.criteria.slice(0, 2),
    };
    const withChangedBounds: Rubric = {
      ...SYNTHETIC_RUBRIC,
      criteria: SYNTHETIC_RUBRIC.criteria.map((criterion, index) =>
        index === 0 ? { ...criterion, maxScore: 80 } : criterion,
      ),
    };

    expect(
      requiresGradingLockForRubricUpdate(SYNTHETIC_RUBRIC, textEdited),
    ).toBe(false);
    expect(
      requiresGradingLockForRubricUpdate(SYNTHETIC_RUBRIC, reordered),
    ).toBe(false);
    expect(
      requiresGradingLockForRubricUpdate(SYNTHETIC_RUBRIC, withAddedCriterion),
    ).toBe(true);
    expect(
      requiresGradingLockForRubricUpdate(
        SYNTHETIC_RUBRIC,
        withDeletedCriterion,
      ),
    ).toBe(true);
    expect(
      requiresGradingLockForRubricUpdate(SYNTHETIC_RUBRIC, withChangedBounds),
    ).toBe(true);

    const itemA: SubmissionItem = {
      id: "A",
      name: "Alpha",
      email: "",
      tag: "",
      externalUrl: "",
      fileReference: "",
      metadata: {},
      media: null,
    };
    const itemB: SubmissionItem = {
      id: "B",
      name: "Beta",
      email: "",
      tag: "",
      externalUrl: "",
      fileReference: "",
      metadata: {},
      media: null,
    };
    const itemC: SubmissionItem = {
      id: "C",
      name: "Gamma",
      email: "",
      tag: "",
      externalUrl: "",
      fileReference: "",
      metadata: {},
      media: null,
    };
    expect(
      requiresGradingLockForItemsUpdate([itemA, itemB], [itemB, itemA]),
    ).toBe(false);
    expect(
      requiresGradingLockForItemsUpdate(
        [itemA, itemB],
        [{ ...itemA, name: "Alpha Renamed" }, itemB],
      ),
    ).toBe(false);
    expect(
      requiresGradingLockForItemsUpdate([itemA, itemB], [itemA, itemB, itemC]),
    ).toBe(true);
    expect(requiresGradingLockForItemsUpdate([itemA, itemB], [itemA])).toBe(
      true,
    );
  });

  it("evaluates shared diff and alert row highlight rules consistently", () => {
    const baseRules = createDefaultRoomRules();
    const item: SubmissionItem = {
      id: "ITEM-HL",
      name: "Highlight Item",
      email: "",
      tag: "",
      externalUrl: "",
      fileReference: "",
      metadata: {},
      media: null,
    };
    const criterionOnlyDiff = computeItemDiff(
      item,
      [
        makeGrade("ITEM-HL", "J1", 40, 10, 0),
        makeGrade("ITEM-HL", "J2", 20, 30, 0),
      ],
      SYNTHETIC_RUBRIC,
      { ...baseRules, totalDiffThreshold: 15, criterionDiffThreshold: 10 },
    );
    expect(criterionOnlyDiff.hasTotalDiffWarning).toBe(false);
    expect(criterionOnlyDiff.hasCriterionDiffWarning).toBe(true);

    expect(
      shouldHighlightDiffRow(criterionOnlyDiff, {
        ...baseRules,
        diffRowHighlight: "none",
      }),
    ).toBe(false);
    expect(
      shouldHighlightDiffRow(criterionOnlyDiff, {
        ...baseRules,
        diffRowHighlight: "total",
      }),
    ).toBe(false);
    expect(
      shouldHighlightDiffRow(criterionOnlyDiff, {
        ...baseRules,
        diffRowHighlight: "any",
      }),
    ).toBe(true);
    expect(
      shouldHighlightDiffRow(null, { ...baseRules, diffRowHighlight: "any" }),
    ).toBe(false);

    expect(
      shouldHighlightAlertRow(true, true, {
        ...baseRules,
        alertRowHighlight: "none",
      }),
    ).toBe(false);
    expect(
      shouldHighlightAlertRow(true, true, {
        ...baseRules,
        alertRowHighlight: "disqualified",
      }),
    ).toBe(true);
    expect(
      shouldHighlightAlertRow(false, false, {
        ...baseRules,
        alertRowHighlight: "disqualified",
      }),
    ).toBe(false);
    expect(
      shouldHighlightAlertRow(false, false, {
        ...baseRules,
        alertRowHighlight: "fail_and_disqualified",
      }),
    ).toBe(true);
    expect(
      shouldHighlightAlertRow(false, true, {
        ...baseRules,
        alertRowHighlight: "fail_and_disqualified",
      }),
    ).toBe(false);
  });

  it("sorts reviews chronologically and displays the 3 most recent in ascending order when collapsed", () => {
    const rawGrades: GradeRecord[] = [
      {
        ...makeGrade("ITEM-1", "Judge4", 40, 20, 0),
        submittedAt: 400,
        updatedAt: 400,
      },
      {
        ...makeGrade("ITEM-1", "Judge2", 30, 20, 0),
        submittedAt: 200,
        updatedAt: 200,
      },
      {
        ...makeGrade("ITEM-1", "Judge5", 45, 25, 0),
        submittedAt: 500,
        updatedAt: 500,
      },
      {
        ...makeGrade("ITEM-1", "Judge1", 25, 15, 0),
        submittedAt: 100,
        updatedAt: 100,
      },
      {
        ...makeGrade("ITEM-1", "Judge3", 35, 20, 0),
        submittedAt: 300,
        updatedAt: 300,
      },
    ];

    const sorted = sortGradesChronologically(rawGrades);
    expect(sorted.map((grade) => grade.judgeName)).toEqual([
      "Judge1",
      "Judge2",
      "Judge3",
      "Judge4",
      "Judge5",
    ]);

    const threeOnly = selectDisplayedReviews(sorted.slice(0, 3), false);
    expect(threeOnly.hiddenCount).toBe(0);
    expect(threeOnly.displayed.map((grade) => grade.judgeName)).toEqual([
      "Judge1",
      "Judge2",
      "Judge3",
    ]);

    const fiveCollapsed = selectDisplayedReviews(sorted, false);
    expect(fiveCollapsed.hiddenCount).toBe(2);
    expect(fiveCollapsed.displayed.map((grade) => grade.judgeName)).toEqual([
      "Judge3",
      "Judge4",
      "Judge5",
    ]);

    const fiveExpanded = selectDisplayedReviews(sorted, true);
    expect(fiveExpanded.hiddenCount).toBe(2);
    expect(fiveExpanded.displayed.map((grade) => grade.judgeName)).toEqual([
      "Judge1",
      "Judge2",
      "Judge3",
      "Judge4",
      "Judge5",
    ]);

    const regraded = sortGradesChronologically(
      rawGrades.map((grade) =>
        grade.judgeName === "Judge1" ? { ...grade, updatedAt: 600 } : grade,
      ),
    );
    expect(
      selectDisplayedReviews(regraded, false).displayed.map(
        (grade) => grade.judgeName,
      ),
    ).toEqual(["Judge4", "Judge5", "Judge1"]);
  });
});
