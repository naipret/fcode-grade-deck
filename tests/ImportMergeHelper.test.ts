import { describe, expect, it } from "vitest";
import type { Criterion, SubmissionItem } from "../src/model/DomainTypes";
import {
  countCriterionDuplicates,
  countSubmissionDuplicates,
  formatImportSummary,
  mergeImportedCriteria,
  mergeImportedSubmissions,
} from "../src/util/ImportMergeHelper";

function makeSubmission(
  overrides: Partial<SubmissionItem> & Pick<SubmissionItem, "id" | "name">,
): SubmissionItem {
  return {
    email: "",
    tag: "",
    externalUrl: "",
    fileReference: "",
    metadata: {},
    media: null,
    ...overrides,
  };
}

function makeCriterion(
  overrides: Partial<Criterion> &
    Pick<Criterion, "id" | "category" | "name" | "minScore" | "maxScore">,
): Criterion {
  return {
    description: "",
    notes: "",
    ...overrides,
  };
}

describe("ImportMergeHelper", () => {
  describe("submission duplicate detection and merge modes", () => {
    const existing: SubmissionItem[] = [
      makeSubmission({
        id: "SUB-1",
        name: "Original Alpha",
        email: "old@example.test",
        tag: "Track A",
        disqualified: true,
        disqualifiedReason: "Plagiarism",
        disqualifiedAt: 1700000000000,
        disqualifiedBy: "Host",
        media: {
          fileName: "alpha.pdf",
          mimeType: "application/pdf",
          byteLength: 1024,
          kind: "pdf",
        },
      }),
      makeSubmission({
        id: "SUB-2",
        name: "Beta",
      }),
    ];

    const incoming: SubmissionItem[] = [
      makeSubmission({
        id: "sub-1",
        name: "Updated Alpha",
        email: "new@example.test",
        tag: "Track B",
        fileReference: "alpha-v2.pdf",
      }),
      makeSubmission({
        id: "SUB-3",
        name: "Gamma",
        fileReference: "gamma.pdf",
      }),
    ];

    it("counts case-insensitive normalized submission ID duplicates", () => {
      expect(countSubmissionDuplicates(existing, incoming)).toBe(1);
      expect(
        countSubmissionDuplicates(existing, [
          makeSubmission({ id: "SUB-9", name: "Unique" }),
        ]),
      ).toBe(0);
    });

    it("skips duplicate submissions in skip mode", () => {
      const merged = mergeImportedSubmissions(existing, incoming, "skip");
      expect(merged.addedCount).toBe(1);
      expect(merged.overwrittenCount).toBe(0);
      expect(merged.copiedCount).toBe(0);
      expect(merged.skippedCount).toBe(1);
      expect(merged.items.map((item) => item.id)).toEqual([
        "SUB-1",
        "SUB-2",
        "SUB-3",
      ]);
      expect(merged.items[0]?.name).toBe("Original Alpha");
      expect(merged.affectedItems.map((item) => item.id)).toEqual(["SUB-3"]);
    });

    it("overwrites metadata while preserving ID, disqualification fields, and uploaded media", () => {
      const merged = mergeImportedSubmissions(existing, incoming, "overwrite");
      expect(merged.addedCount).toBe(1);
      expect(merged.overwrittenCount).toBe(1);
      expect(merged.copiedCount).toBe(0);
      expect(merged.skippedCount).toBe(0);
      expect(merged.items).toHaveLength(3);
      const updated = merged.items[0];
      expect(updated?.id).toBe("SUB-1");
      expect(updated?.name).toBe("Updated Alpha");
      expect(updated?.email).toBe("new@example.test");
      expect(updated?.tag).toBe("Track B");
      expect(updated?.disqualified).toBe(true);
      expect(updated?.disqualifiedReason).toBe("Plagiarism");
      expect(updated?.disqualifiedAt).toBe(1700000000000);
      expect(updated?.disqualifiedBy).toBe("Host");
      expect(updated?.media?.fileName).toBe("alpha.pdf");
      expect(updated?.fileReference).toBe("alpha-v2.pdf");
      expect(merged.affectedItems.map((item) => item.id)).toEqual([
        "SUB-1",
        "SUB-3",
      ]);
    });

    it("preserves uploaded fileReference when overwriting without a file reference column", () => {
      const incomingWithoutFileRef: SubmissionItem[] = [
        makeSubmission({
          id: "SUB-1",
          name: "Metadata Only Update",
          tag: "Track Z",
          fileReference: "",
        }),
      ];
      const merged = mergeImportedSubmissions(
        existing,
        incomingWithoutFileRef,
        "overwrite",
      );
      const updated = merged.items[0];
      expect(updated?.media?.fileName).toBe("alpha.pdf");
      expect(updated?.fileReference).toBe("alpha.pdf");
    });

    it("replaces link media when overwriting a link-only submission", () => {
      const linkExisting: SubmissionItem[] = [
        makeSubmission({
          id: "LINK-1",
          name: "Old Link",
          externalUrl: "https://old.example.test",
          media: {
            fileName: "https://old.example.test",
            mimeType: "text/uri-list",
            byteLength: 0,
            kind: "link",
          },
        }),
      ];
      const linkIncoming: SubmissionItem[] = [
        makeSubmission({
          id: "LINK-1",
          name: "New Link",
          externalUrl: "https://new.example.test",
          media: {
            fileName: "https://new.example.test",
            mimeType: "text/uri-list",
            byteLength: 0,
            kind: "link",
          },
        }),
      ];
      const merged = mergeImportedSubmissions(
        linkExisting,
        linkIncoming,
        "overwrite",
      );
      expect(merged.items[0]?.externalUrl).toBe("https://new.example.test");
      expect(merged.items[0]?.media?.fileName).toBe("https://new.example.test");
    });

    it("keeps duplicate submissions as copies with unique numeric suffixes", () => {
      const withExistingCopy = [
        ...existing,
        makeSubmission({ id: "sub-1-2", name: "Existing Copy" }),
      ];
      const merged = mergeImportedSubmissions(
        withExistingCopy,
        incoming,
        "copy",
      );
      expect(merged.addedCount).toBe(1);
      expect(merged.copiedCount).toBe(1);
      expect(merged.overwrittenCount).toBe(0);
      expect(merged.skippedCount).toBe(0);
      expect(merged.items.map((item) => item.id)).toEqual([
        "SUB-1",
        "SUB-2",
        "sub-1-2",
        "sub-1-3",
        "SUB-3",
      ]);
      expect(merged.affectedItems.map((item) => item.id)).toEqual([
        "sub-1-3",
        "SUB-3",
      ]);
    });
  });

  describe("rubric criterion duplicate detection and merge modes", () => {
    const existing: Criterion[] = [
      makeCriterion({
        id: "crit-original-1",
        category: "Code",
        name: "Correctness",
        minScore: 0,
        maxScore: 10,
        description: "Old desc",
      }),
      makeCriterion({
        id: "crit-original-2",
        category: "Design",
        name: "Clarity",
        minScore: 0,
        maxScore: 5,
      }),
    ];

    const incoming: Criterion[] = [
      makeCriterion({
        id: "criterion-1",
        category: " code ",
        name: "correctness",
        minScore: 0,
        maxScore: 20,
        description: "Updated desc",
      }),
      makeCriterion({
        id: "criterion-2",
        category: "Delivery",
        name: "Presentation",
        minScore: 0,
        maxScore: 10,
      }),
    ];

    it("counts case-insensitive normalized category and name duplicates", () => {
      expect(countCriterionDuplicates(existing, incoming)).toBe(1);
      expect(
        countCriterionDuplicates(existing, [
          makeCriterion({
            id: "criterion-1",
            category: "Other",
            name: "Correctness",
            minScore: 0,
            maxScore: 10,
          }),
        ]),
      ).toBe(0);
    });

    it("skips duplicates in skip mode and ensures unique criterion IDs", () => {
      const merged = mergeImportedCriteria(existing, incoming, "skip");
      expect(merged.addedCount).toBe(1);
      expect(merged.skippedCount).toBe(1);
      expect(merged.criteria).toHaveLength(3);
      expect(merged.criteria[0]?.maxScore).toBe(10);
      expect(merged.boundsChangedCriterionIds).toEqual([]);
      expect(new Set(merged.criteria.map((c) => c.id)).size).toBe(3);
    });

    it("preserves original criterion ID on overwrite and reports bounds changes", () => {
      const merged = mergeImportedCriteria(existing, incoming, "overwrite");
      expect(merged.addedCount).toBe(1);
      expect(merged.overwrittenCount).toBe(1);
      expect(merged.criteria).toHaveLength(3);
      expect(merged.criteria[0]?.id).toBe("crit-original-1");
      expect(merged.criteria[0]?.maxScore).toBe(20);
      expect(merged.criteria[0]?.description).toBe("Updated desc");
      expect(merged.boundsChangedCriterionIds).toEqual(["crit-original-1"]);
    });

    it("does not report bounds changes when overwritten bounds remain identical", () => {
      const sameBoundsIncoming: Criterion[] = [
        makeCriterion({
          id: "criterion-1",
          category: "Code",
          name: "Correctness",
          minScore: 0,
          maxScore: 10,
          description: "Text only update",
        }),
      ];
      const merged = mergeImportedCriteria(
        existing,
        sameBoundsIncoming,
        "overwrite",
      );
      expect(merged.overwrittenCount).toBe(1);
      expect(merged.boundsChangedCriterionIds).toEqual([]);
    });

    it("appends unique parenthesized suffix in copy mode", () => {
      const withCopy = [
        ...existing,
        makeCriterion({
          id: "crit-copy-2",
          category: "Code",
          name: "Correctness (2)",
          minScore: 0,
          maxScore: 10,
        }),
      ];
      const merged = mergeImportedCriteria(withCopy, incoming, "copy");
      expect(merged.copiedCount).toBe(1);
      expect(merged.addedCount).toBe(1);
      expect(merged.criteria.map((c) => c.name)).toEqual([
        "Correctness",
        "Clarity",
        "Correctness (2)",
        "correctness (3)",
        "Presentation",
      ]);
      expect(new Set(merged.criteria.map((c) => c.id)).size).toBe(5);
    });
  });

  describe("formatImportSummary", () => {
    it("formats empty and mixed import summaries clearly", () => {
      expect(
        formatImportSummary({
          nounSingular: "criterion",
          nounPlural: "criteria",
          addedCount: 0,
          overwrittenCount: 0,
          copiedCount: 0,
          skippedCount: 2,
        }),
      ).toBe("No criteria changed (2 duplicates skipped).");

      expect(
        formatImportSummary({
          nounSingular: "submission",
          nounPlural: "submissions",
          addedCount: 1,
          overwrittenCount: 2,
          copiedCount: 1,
          skippedCount: 0,
          attachedFileCount: 2,
        }),
      ).toBe(
        "Import applied: 1 submission added, 2 overwritten, 1 copy added, 2 files attached.",
      );
    });
  });
});
