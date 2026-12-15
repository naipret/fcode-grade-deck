import { describe, expect, it } from "vitest";
import {
  computeGlobalDiff,
  computeItemDiff,
  isItemDiffFlagged,
} from "../src/controller/DiffEngine";
import {
  aggregateScores,
  areAllCriteriaCovered,
  buildDisambiguatedJudgeLabels,
  clampCriterionScore,
  computeAggregatedItemScore,
  computeGradeTotal,
  countCoveredCriteria,
  filterSnapshotForViewer,
  filterVisibleGrades,
  hasRequiredComment,
  isPassScore,
  resolveJudgeKey,
  sanitizeCriterionComments,
  validateGradeScores,
  validateRubricTextUpdate,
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
  name: "Test Rubric",
  description: "Synthetic rubric for scoring and diff tests.",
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
    expect(isItemDiffFlagged(splitDiff, rules)).toBe(true);
    expect(
      isItemDiffFlagged(splitDiff, {
        ...rules,
        diffWarningMode: "total_only",
      }),
    ).toBe(false);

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

  it("validates text-only rubric updates and rejects structural mutations", () => {
    const updated = validateRubricTextUpdate(SYNTHETIC_RUBRIC, {
      ...SYNTHETIC_RUBRIC,
      name: "  Updated Rubric Title  ",
      description: "  Clarified instructions  ",
      criteria: SYNTHETIC_RUBRIC.criteria.map((criterion, index) =>
        index === 0
          ? {
              ...criterion,
              category: "  Core  ",
              name: "  Architecture  ",
              description: "  Updated description  ",
              notes: "  Updated notes  ",
            }
          : criterion,
      ),
    });
    expect(updated.name).toBe("Updated Rubric Title");
    expect(updated.description).toBe("Clarified instructions");
    expect(updated.criteria[0]?.category).toBe("Core");
    expect(updated.criteria[0]?.name).toBe("Architecture");

    expect(() =>
      validateRubricTextUpdate(SYNTHETIC_RUBRIC, {
        ...SYNTHETIC_RUBRIC,
        id: "other-id",
      }),
    ).toThrow(/identifier/i);

    expect(() =>
      validateRubricTextUpdate(SYNTHETIC_RUBRIC, {
        ...SYNTHETIC_RUBRIC,
        criteria: SYNTHETIC_RUBRIC.criteria.slice(0, 2),
      }),
    ).toThrow(/added or removed/i);

    expect(() =>
      validateRubricTextUpdate(SYNTHETIC_RUBRIC, {
        ...SYNTHETIC_RUBRIC,
        criteria: [...SYNTHETIC_RUBRIC.criteria].reverse(),
      }),
    ).toThrow(/order and identifiers/i);

    expect(() =>
      validateRubricTextUpdate(SYNTHETIC_RUBRIC, {
        ...SYNTHETIC_RUBRIC,
        criteria: SYNTHETIC_RUBRIC.criteria.map((criterion, index) =>
          index === 0 ? { ...criterion, maxScore: 99 } : criterion,
        ),
      }),
    ).toThrow(/score bounds/i);

    expect(() =>
      validateRubricTextUpdate(SYNTHETIC_RUBRIC, {
        ...SYNTHETIC_RUBRIC,
        criteria: SYNTHETIC_RUBRIC.criteria.map((criterion, index) =>
          index === 2 ? { ...criterion, minScore: 0 } : criterion,
        ),
      }),
    ).toThrow(/score bounds/i);
  });
});
