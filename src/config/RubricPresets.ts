import type { Rubric } from "../model/DomainTypes";

/**
 * Built-in general-purpose rubric presets available in the Host Setup Wizard.
 */
export const BUILT_IN_RUBRIC_PRESETS: readonly Rubric[] = [
  {
    id: "blank-custom",
    name: "Blank Custom",
    description:
      "Empty starting template with a single criterion ready for customization.",
    criteria: [
      {
        id: "criterion-1",
        category: "General",
        name: "Overall Quality",
        description: "Evaluate completeness, clarity, and execution quality.",
        notes: "Adjust score bounds and quick scores in the rubric editor.",
        maxScore: 100,
        minScore: 0,
        quickScores: [0, 50, 75, 100],
      },
    ],
  },
  {
    id: "hackathon-project",
    name: "Hackathon Project",
    description:
      "Evaluates working software prototypes across problem fit, technical execution, and demo clarity.",
    criteria: [
      {
        id: "hack-problem",
        category: "Product",
        name: "Problem Fit and Impact",
        description:
          "Measures clarity of the target problem and practical value for intended users.",
        notes:
          "Award full points when the user workflow is concrete and validated.",
        maxScore: 25,
        minScore: 0,
        quickScores: [0, 10, 18, 25],
      },
      {
        id: "hack-tech",
        category: "Engineering",
        name: "Technical Execution",
        description:
          "Assesses architecture quality, code reliability, and working integration.",
        notes:
          "Verify live functionality or repository artifacts before awarding top band.",
        maxScore: 30,
        minScore: 0,
        quickScores: [0, 15, 22, 30],
      },
      {
        id: "hack-innovation",
        category: "Product",
        name: "Originality and Creativity",
        description:
          "Evaluates novelty of the approach or meaningful synthesis of existing tools.",
        notes: "Focus on thoughtful problem solving rather than buzzwords.",
        maxScore: 20,
        minScore: 0,
        quickScores: [0, 10, 15, 20],
      },
      {
        id: "hack-ux",
        category: "Design",
        name: "Usability and Interface",
        description:
          "Measures visual clarity, responsive behavior, and intuitive navigation.",
        notes: "Check core task completion without operator guidance.",
        maxScore: 15,
        minScore: 0,
        quickScores: [0, 8, 12, 15],
      },
      {
        id: "hack-pitch",
        category: "Presentation",
        name: "Demo and Documentation",
        description:
          "Assesses clarity of walkthrough, setup instructions, and scope honesty.",
        notes: "Deduct points if demo video or README omits key claims.",
        maxScore: 10,
        minScore: 0,
        quickScores: [0, 5, 8, 10],
      },
    ],
  },
  {
    id: "design-and-poster",
    name: "Design and Poster",
    description:
      "Evaluates visual design artifacts across hierarchy, typography, composition, and brand alignment.",
    criteria: [
      {
        id: "design-hierarchy",
        category: "Composition",
        name: "Visual Hierarchy and Layout",
        description:
          "Guides viewer attention cleanly from primary headline to supporting details.",
        notes: "Check whitespace balance, alignment grid, and focal point.",
        maxScore: 30,
        minScore: 0,
        quickScores: [0, 15, 24, 30],
      },
      {
        id: "design-typography",
        category: "Craft",
        name: "Typography and Readability",
        description:
          "Uses legible type pairings, consistent scale, and sufficient contrast.",
        notes: "Penalize cramped line spacing or unreadable body text.",
        maxScore: 25,
        minScore: 0,
        quickScores: [0, 12, 20, 25],
      },
      {
        id: "design-color",
        category: "Craft",
        name: "Color Harmony and Contrast",
        description:
          "Applies a cohesive palette with accessible foreground and background contrast.",
        notes: "Verify legibility at both thumbnail and full-page scales.",
        maxScore: 20,
        minScore: 0,
        quickScores: [0, 10, 16, 20],
      },
      {
        id: "design-concept",
        category: "Concept",
        name: "Message Clarity and Originality",
        description:
          "Communicates the core theme accurately without visual clutter or stock clichés.",
        notes: "Assess whether key call to action stands out immediately.",
        maxScore: 25,
        minScore: 0,
        quickScores: [0, 12, 18, 25],
      },
    ],
  },
  {
    id: "essay-and-article",
    name: "Essay and Article",
    description:
      "Evaluates written essays or technical articles across thesis clarity, evidence, structure, and style.",
    criteria: [
      {
        id: "essay-thesis",
        category: "Argument",
        name: "Thesis and Focus",
        description:
          "Establishes a clear central claim and maintains focus throughout every section.",
        notes: "Look for a concrete position stated early in the piece.",
        maxScore: 25,
        minScore: 0,
        quickScores: [0, 12, 20, 25],
      },
      {
        id: "essay-evidence",
        category: "Argument",
        name: "Evidence and Reasoning",
        description:
          "Supports claims with accurate examples, citations, or logical analysis.",
        notes:
          "Check whether counterarguments or limitations are addressed fairly.",
        maxScore: 30,
        minScore: 0,
        quickScores: [0, 15, 24, 30],
      },
      {
        id: "essay-structure",
        category: "Organization",
        name: "Structure and Flow",
        description:
          "Connects paragraphs with clear transitions and logical progression.",
        notes:
          "Evaluate opening hook, section ordering, and conclusion precision.",
        maxScore: 20,
        minScore: 0,
        quickScores: [0, 10, 15, 20],
      },
      {
        id: "essay-style",
        category: "Mechanics",
        name: "Clarity and Mechanics",
        description:
          "Demonstrates concise prose, accurate grammar, and consistent formatting.",
        notes: "Flag repetitive phrasing or unedited typographical errors.",
        maxScore: 25,
        minScore: 0,
        quickScores: [0, 12, 20, 25],
      },
    ],
  },
  {
    id: "resume-review",
    name: "Resume Review",
    description:
      "General-purpose resume and portfolio review rubric supporting positive points, zero-max penalties, and open-ended deductions.",
    criteria: [
      {
        id: "resume-layout",
        category: "Presentation",
        name: "Layout and Visual Hierarchy",
        description:
          "Clean single-column or structured grid, readable margins, and consistent section spacing.",
        notes: "Deduct points if dense walls of text obscure key sections.",
        maxScore: 20,
        minScore: 0,
        quickScores: [0, 10, 15, 20],
      },
      {
        id: "resume-experience",
        category: "Content",
        name: "Experience and Measurable Impact",
        description:
          "Uses active verbs and concrete outcomes when describing projects, internships, or leadership.",
        notes:
          "Check for specific metrics, scope, and individual contributions.",
        maxScore: 35,
        minScore: 0,
        quickScores: [0, 15, 25, 35],
      },
      {
        id: "resume-skills",
        category: "Content",
        name: "Skills and Portfolio Relevance",
        description:
          "Lists verified technical or domain skills aligned with verifiable project links.",
        notes:
          "Confirm external links resolve and reflect claimed competencies.",
        maxScore: 25,
        minScore: 0,
        quickScores: [0, 12, 20, 25],
      },
      {
        id: "resume-file",
        category: "Formatting",
        name: "File Naming and Format Compliance",
        description:
          "Follows requested document format and clear identifying file naming conventions.",
        notes:
          "Apply conditional deductions described in room instructions when required.",
        maxScore: 20,
        minScore: 0,
        quickScores: [0, 10, 20],
      },
      {
        id: "resume-watermark",
        category: "Penalties",
        name: "Template Watermark or Broken Export",
        description:
          "Zero-maximum penalty criterion for intrusive watermarks or corrupted text layers.",
        notes:
          "Apply -5 when an unremoved template watermark appears; 0 when clean.",
        maxScore: 0,
        minScore: -10,
        quickScores: [-10, -5, 0],
      },
      {
        id: "resume-integrity",
        category: "Penalties",
        name: "Discretionary Integrity or Policy Deduction",
        description:
          "Open-ended penalty criterion for severe plagiarism, fabricated claims, or missing required artifacts.",
        notes:
          "Enter any appropriate negative adjustment or 0 when no issue is present.",
        maxScore: 0,
        minScore: null,
        quickScores: [-30, -20, -10, 0],
      },
    ],
  },
];

/**
 * Creates a deep clone of a built-in rubric preset by identifier.
 *
 * @param presetId preset identifier from BUILT_IN_RUBRIC_PRESETS
 * @returns cloned Rubric or the first preset when not found
 */
export function cloneRubricPreset(presetId: string): Rubric {
  const found =
    BUILT_IN_RUBRIC_PRESETS.find((preset) => preset.id === presetId) ??
    BUILT_IN_RUBRIC_PRESETS[0];
  if (found === undefined) {
    return {
      id: "blank-custom",
      name: "Blank Custom",
      description: "Empty rubric",
      criteria: [],
    };
  }
  return {
    id: found.id,
    name: found.name,
    description: found.description,
    criteria: found.criteria.map((criterion) => ({
      ...criterion,
      quickScores: [...criterion.quickScores],
    })),
  };
}
