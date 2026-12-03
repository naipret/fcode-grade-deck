# Engineering Writing Style Guide

This style guide defines prose conventions across project documentation, architectural specifications, commit summaries, and user interface copy in `fcode-rubric-grader`.

---

## 1. Principles of Technical Voice

Technical prose informs engineers and operators with directness and precision.

- State facts and mechanisms directly without introductory filler clauses.
- Use active voice and name the component performing the action.
- Maintain an objective, neutral tone without subjective praise or marketing adjectives.
- Conclude a section once the technical explanation finishes without appending summary paragraphs.
- Omit decorative emojis across documentation and user interface strings.

---

## 2. Typography and Visual Noise

Formatting clarifies structural hierarchy and never simulates emotional emphasis.

### Prohibition of Mid-Sentence Bold Text

Do not bold words inside running sentences for emphasis. Bold styling is reserved strictly for table column headers, warning labels, and the single initial definition of an unfamiliar term.

### Prohibition of Bold-Prefix Bullet Lists

Do not prefix bulleted items with a bolded noun followed by a colon. Write complete sentences or use a structured comparison table.

| Component           | Responsibility                                                                        |
| ------------------- | ------------------------------------------------------------------------------------- |
| `ScoringEngine`     | Computes grade totals, aggregates multi-judge scores, and enforces visibility filters |
| `DiffEngine`        | Calculates total and per-criterion disagreement across submitted judge reviews        |
| `P2PRoomTransport`  | Synchronizes room state and streams chunked media over Trystero WebRTC DataChannels   |
| `HttpRoomTransport` | Communicates with `LocalServer` over REST endpoints and Server-Sent Events            |

### Inline Code Spans

Wrap exact system identifiers in single backticks. This rule applies to file paths, function signatures, class names, variables, commands, configuration keys, and HTTP routes. Do not wrap ordinary English words or abstract architectural concepts in backticks.

---

## 3. Punctuation and Mechanical Rules

### Ampersands

Spell out the word "and" in regular prose and user interface labels. The ampersand character is permitted only inside programming language operators, formal trademarked names, and narrow table column headers.

### Slashes

Do not join nouns or adjectives with slashes in prose or user interface labels. Write "Pass or Fail" rather than "Pass/Fail", "View Diff" rather than "View/Diff", and "Import and Export" rather than "Import/Export". Slashes remain valid inside file paths, URLs, and HTTP routes such as `/api/health`.

### Parentheses

State critical technical constraints directly in the main clause rather than hiding requirements inside parenthetical remarks.

---

## 4. Anti-Patterns and Required Revisions

| Pattern                              | Defect                     | Required Revision                                     |
| ------------------------------------ | -------------------------- | ----------------------------------------------------- |
| "It is important to note that..."    | Empty throat-clearing      | Begin directly with the subject.                      |
| "Plays a crucial role in..."         | Vague importance           | Name the exact function, interface, or data flow.     |
| "Seamless", "robust", "cutting-edge" | Unsubstantiated praise     | State concrete limits, latency bounds, or invariants. |
| "In order to..."                     | Wordy prepositional phrase | Replace with "to".                                    |
| "In summary", "In conclusion"        | Redundant wrap-up          | Delete the closing paragraph entirely.                |
