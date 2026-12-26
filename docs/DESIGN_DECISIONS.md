# Design Decisions

This document records important design decisions, experiments, and learnings during the development of AI_README MCP.

## Decision 001: Single Tool vs. Split Tools for Context Retrieval

**Date:** 2025-11 (Ongoing Experiment)
**Status:** Exploring
**Current Implementation:** Single tool (`get_context_for_file`)

### Background

The `get_context_for_file` tool is critical for ensuring Claude follows project conventions. It must be triggered before:
- Creating files (Write tool)
- Editing files (Edit tool)
- Planning tasks (TodoWrite tool)

The original implementation used a single tool with comprehensive descriptions covering all scenarios.

### The Question

Would splitting into scenario-specific tools improve trigger accuracy?

**Hypothesis:** More specific tools → clearer triggers → higher accuracy

Example split:
- `create_file_with_context` - for creating new files
- `edit_file_with_context` - for editing existing files
- `plan_with_context` - for planning tasks

### Human Intuition vs. LLM Behavior

**Human perspective:**
- Clear categorization feels better organized
- "This tool is for create, that one is for edit" seems logical
- Specific descriptions should be easier to understand

**Expected outcome:** Higher trigger rate

### Experimental Results

**Baseline (Single Tool):**
- Trigger rate: ~80%
- Tool: `get_context_for_file`
- Description: Comprehensive, covering all scenarios

**Split Version:**
- Trigger rate: ~30% (significant drop!)
- Tools: `create_file_with_context`, `edit_file_with_context`, `plan_with_context`
- Description: Scenario-specific, detailed

### Analysis: Why Did Splitting Reduce Trigger Rate?

#### 1. Decision Paralysis

**Single tool:**
```
User says: "Add error handling"
Claude: → Sees keyword "add" → Calls get_context_for_file (1 decision)
```

**Split tools:**
```
User says: "Add error handling"
Claude: → Sees "add"
        → Is this create_file_with_context? (has "add" keyword)
        → Or edit_file_with_context? (adding to existing file)
        → Overthinks → Skips entirely
```

#### 2. Keyword Ambiguity

The word "add" is inherently ambiguous:
- "Add a new file" → create
- "Add error handling to middleware.ts" → edit
- "Add validation logic" → edit

With split tools, Claude must interpret intent before choosing a tool. This adds cognitive load.

#### 3. Diluted Imperative Language

**Single tool:**
```
🚨 MANDATORY FIRST STEP: Call this BEFORE planning or coding
⚠️  CRITICAL RULE: You MUST call this tool BEFORE:
```
All imperative force points to ONE tool.

**Split tools:**
```
🚨 BEFORE creating NEW files...
🚨 BEFORE editing files...
🚨 BEFORE planning tasks...
```
Imperative force is distributed across 3 tools. Claude can rationalize:
"This isn't purely 'create' or 'edit', maybe I can skip..."

#### 4. LLM Tool Selection Mechanism

According to Anthropic's documentation, Claude:
1. Reads all tool descriptions
2. Reasons about which tool fits best
3. More reasoning steps → higher chance of error/skip

**Cognitive Load Theory:**
- Single tool: 1 decision step
- Split tools: 3+ decision steps (identify scenario → map to tool → select)

### Key Insight: The Prompt Engineering Paradox

> **For LLMs: Simple + Forceful > Precise + Categorized**

This contradicts human intuition where categorization aids understanding.

### Improvements Attempted on Split Version

To maximize the split version's potential, we enhanced:

1. **Stronger imperative language:**
   - Changed "BEFORE creating" → "MANDATORY: Call this BEFORE"
   - Added "You MUST call this tool when:"

2. **Disambiguation guides:**
   ```
   ⚠️  IMPORTANT DISTINCTION:
      • "Add error handling to middleware.ts" → USE edit_file_with_context
      • "Create a new Button.tsx" → USE create_file_with_context
   ```

3. **Removed escape routes:**
   - Deleted generic `get_context_for_file` fallback
   - Forces choice between the three specific tools

4. **Clarified trigger keywords:**
   - Listed pattern matches: `"add [feature/logic] to [existing file]"`

### Current Status

**Ongoing experiment** - Split version has been strengthened but not yet proven superior.

Both versions are preserved:
- Production: Single tool (better proven track record)
- Experimental: Split tools (in `src/index.ts` with enhancements)
- Backup: `src/index_origin.ts` (original single-tool implementation)

### Future Considerations

**If split version improves:**
- Document what specific changes led to improvement
- Consider this as evidence that LLM tool selection is evolving

**If split version remains inferior:**
- Strong evidence that "single simple tool > multiple specific tools"
- Valuable learning for MCP design patterns
- Confirms cognitive load theory in LLM context

### Lessons Learned

1. **Test assumptions:** What seems logical for humans may not work for LLMs
2. **Measure objectively:** Use trigger rate as a concrete metric
3. **Preserve experiments:** Keep both versions for comparison
4. **Document uncertainty:** It's okay to say "we're still exploring"

### References

- Original implementation: `src/index_origin.ts`
- Enhanced split version: `src/index.ts` (current)
- Related discussion: [Link to GitHub issue/PR if applicable]

---

**Note:** This is an active area of research. Findings may change as LLM capabilities evolve.

---

## Decision 002: Checking Diffs Against AI_README Rules

**Date:** 2026-12
**Status:** Implemented, unreleased
**Current Implementation:** `get_rules_for_diff` tool + `check` and `learn` plugin skills

### Background

The server covered recording conventions (`update_ai_readme`) and injecting them before edits (`get_context_for_file`, SessionStart hook). Nothing verified afterwards that a change followed them. Getting the rules into context is not the same as obeying them: the model can read a rule and still break it, and edits made by people or by agents without this server never see the rules at all.

### Decisions

1. **The tool collects, the skill judges.** `get_rules_for_diff` is deterministic: changed files -> covering READMEs -> rules. No LLM call, same as `compress_ai_readme`. Judging whether a diff breaks a rule is the host model's job, in the `check` skill. The server needs no API key and costs nothing to run.
2. **One bullet = one rule.** The writing guide already defines a bullet as one fact, so the parser follows the format instead of inventing one. Paragraphs and tables outside bullets are rules too.
3. **Each README once.** Reviewing with `get_context_for_file` meant one call per directory, each repeating the parent chain.
4. **Only project rules.** `check` deliberately ignores generic bugs, security and style. Those belong to general reviewers, and keeping them out is what keeps AI_README files short.
5. **Report-only, warn not block.** LLM judgment is not deterministic; a gate that flips between runs gets bypassed.
6. **Instruction files are listed, not parsed.** CLAUDE.md / AGENTS.md hold project rules in no fixed format.

### Measured

- Planted-violation trial (5 violations + 1 out-of-scope decoy, run by an agent that did not know what was planted): 5/5 caught; the decoy, a hard-coded key, was correctly left to a security review.
- On a real 40-README monorepo, stale-reference checking found 3 real broken paths and 0 false positives, after three rounds of narrowing:
  - Resolution relative to parent directories and by path tail: deep READMEs write paths relative to the app root.
  - Existence checked against `DEFAULT_EXCLUDE_PATTERNS` only. A project's `excludePatterns` means "find no READMEs here", not "these files do not exist".
  - Lines recording a rename, and one-segment directories (`order/` is often a storage prefix), are skipped.

### Related fixes in the same change

- The scanner now passes `dot: true` to glob. `.github/AI_README.md` was invisible to every tool.
- `get_context_for_file` demands `init_ai_readme` only when the project has NO AI_README at all. A path that no README covers now gets a one-line note instead of "STOP, call init".

### Open

- A pre-push reminder (a Claude Code PreToolUse hook on `git push`, warn-only) is not built yet.
- "Required evidence" sections (for example, "a migration change needs a downgrade") would let `check` verify risk-tier rules. This needs a format decision.
- Done since: a repeatable eval set for the `check` skill, with answer keys and clean diffs. See `evals/README.md`.

---

## Decision 003: Rules That Cross Directories

**Date:** 2026-12
**Status:** Implemented, unreleased
**Current Implementation:** `src/core/overlap.ts` (same-subject rules), `src/core/placement.ts` (delivery, misplaced sections, context weight)

### Background

An audit of a real monorepo with 59 AI_READMEs found two rules that said the opposite about one form. It looked like a section left behind by a split. The git history says otherwise: the two rules were never in the same file. The first was written in another directory's README. Six weeks later the second was recorded beside the form. A README only loads for its own directory and below, so whoever wrote the second rule never saw the first, and nothing told them. The contradiction stayed for almost four months.

Directory inheritance was the only delivery path, and every check read one file at a time.

### Decisions

1. **Record once, deliver to both sides.** A rule that ties two directories names the other side's file path. `get_context_for_file` and `get_rules_for_diff` show it for that file even though its README does not load there. Writing the rule on both sides was the alternative; that is how copies drift. A section applies as a whole when its heading names the path, or when it holds a line that is only a pointer ("See shared/excel.ts."): sending that line alone would send no rule. Two limits keep this from handing a README authority it should not have: rules that load for the file win over a rule delivered from elsewhere, and a submodule or vendored package only speaks for its own files. Within one repository, READMEs are trusted like its code: same authors, same review.
2. **No "Cross-directory dependencies" section.** The validator used to ask every README for one, "can be empty if none". Imports are visible in the code, and an empty heading costs tokens on every read. What matters is coupling the code does not show.
3. **Compare at write time.** `update_ai_readme` lists existing rules on the same subject. That is the one moment the writer still knows which of the two is current.
4. **Only parent/child repeats are reported as duplicates.** Those two files always load together, so the second copy is waste by definition. Copies in sibling directories reach different files and are often deliberate.
5. **Context weight is reported, not enforced.** The tokens one edit loads come from several files, so no single file is at fault and `--strict` does not fail on it.
6. **No check for stale counts.** Of about 100 numbers in those READMEs, fewer than 10 were counts that would go stale; the rest were limits, ports, versions and measurements that explain a rule. A pattern cannot tell them apart, so this is writing guidance.

### Measured

On the same monorepo:

- Delivery: 64 rules are about a file that their README does not load for, so nobody editing that file was shown them. They now reach 42 of 1,276 files, at most 11 rules each. Every other file loads exactly what it did before.
- Duplicates: 11 reported, all real. A model reading all 59 files had listed 5 of them. Four smaller projects: 29 reported, each one the child restating its parent, sometimes in more detail.
- Misplaced sections: 1 reported, the one holding the outdated rule above.
- Context weight: the heaviest edit loads 3,743 tokens over four levels, against a target of 2,200 (that project sets `tokenBudget` to 550). 27 of 59 directories are over.
- Write-time list: replaying the write that created the contradiction, with the READMEs as they were that day, names the old rule. Treating every rule as newly written, 8% would list something, and about 40 of the 46 pairs shared a subject.
- Listing every pair that shares a code identifier found in no third rule raised the 8% to 13%. The real case is found without it, so it was left out.

### Open

- Two contradicting rules that share little wording are not found.
- A cross-directory rule that names only a symbol ("mirrors the backend's `is_expired`"), not a file path, is not delivered to the other side. Decision 004 covers one kind of symbol, fields, for diffs.

---

## Decision 004: Rules a Change Leaves Outdated

**Date:** 2026-12
**Status:** Implemented in 1.15.0
**Current Implementation:** `src/core/placement.ts` (`fieldsSetIn`, `findCrossReferences`), `changedFilesFromGit`, `check` skill

### Background

A branch reversed a decision on purpose. It recorded the new rule, and its code followed it. Two older rules still said the opposite, and `check` reported neither:

- One was listed. Claude read it next to the new one and counted both as followed.
- One was never listed. It named a field of the model and stood beside the model. The branch set that field in another directory, and `get_rules_for_diff` goes by path.

The eval set showed a third gap: git reports a moved file by its new path only, so the rules of the directory it left were not listed.

### Decisions

1. **`check` asks a second question.** After "does the diff break this rule?" it asks "which rule is no longer true once this is merged?". If the diff records the new decision, the older rule is stale. If not, the diff is a violation. Either way a person decides.
2. **A rule that names `Type.field` is listed when a changed file sets that field.** Only an assignment to something named after the type counts. Matching every identifier a rule names was tried on 78 commits of a real project and dropped: a median of 6 more rules per commit, up to 47.
3. **The whole changed file is searched, not only its changed lines.** Staged work, ranges and pull requests arrive as a list of files without a diff, and one way to match serves all of them. The price is a few rules about fields the diff itself does not touch.
4. **A moved file counts at both paths.** The rules of the directory it left are listed, and a path that is gone shows up under stale references.

### Measured

- The eval set: see `evals/README.md`.
- The last 159 commits of a real monorepo, which list 168 rules at the median: field matching adds nothing to 122 of them and 1 to 4 rules to the other 37. Counting both paths of moved files adds no README to any of the 10 commits that move files.

### Open

- Fields set in an object literal, a constructor call or SQL are not found.
- `get_context_for_file` does not do this. It would show the rule before the mistake, but every edit would pay for it, and nobody has measured that yet.
