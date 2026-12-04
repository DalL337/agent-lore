# LORE Feature Brief: Domain-Adaptive Profile System

## 1. Purpose

Extend LORE with a first-class, composable profile system that enables its existing governance framework to operate across different domains, disciplines, technologies, and production workflows without embedding domain-specific assumptions into LORE Core.

A profile defines the professional standards, workflows, deliverables, validation requirements, and review criteria applicable to a particular area of work. LORE Core remains responsible for universal agent governance, accountability, coordination, memory integrity, and enforcement.

The feature must support both existing profiles and the governed discovery, research, creation, and adoption of new profiles when appropriate standards do not already exist.

## 2. Architectural Principles

- **Domain agnosticism:** LORE Core must not depend on a particular industry, discipline, technology, toolchain, project type, or production methodology.
- **Separation of concerns:** Universal governance, domain standards, project-specific requirements, and task-specific instructions must remain distinct.
- **Composition over specialization:** A project may adopt multiple complementary profiles without requiring a dedicated fork of LORE or a monolithic policy.
- **Non-negotiable governance:** Profiles may extend or strengthen core governance but must never disable, weaken, bypass, or silently replace it.
- **Explicit authority:** Research findings, profile recommendations, and generated profile drafts are not active policy until approved through an authorized governance process.
- **Deterministic enforcement:** Effective requirements must be resolvable from approved, version-pinned local artifacts without requiring live research or model inference at enforcement time.
- **Proportionality:** Profile requirements should be relevant to the work being performed and must not impose unnecessary context or procedural overhead.

## 3. Governance Architecture

The implementation must distinguish four layers:

| Layer | Responsibility |
| --- | --- |
| LORE Core | Universal governance, claims, accountability, memory, journals, review integrity, and enforcement mechanisms. |
| Domain profiles | Reusable disciplinary standards, workflows, deliverables, role expectations, and acceptance criteria. |
| Project configuration | Project intent, approved technologies, constraints, conventions, preferences, and project-specific requirements. |
| Task context | Scope, applicable profiles, required deliverables, and task-level acceptance criteria. |

Core governance has highest authority. Project configuration and task context may refine or strengthen applicable profile requirements but must not silently weaken mandatory obligations. Optional defaults and explicitly permitted parameters may be customized within their declared bounds.

Multiple profiles must be composable. Compatible mandatory requirements accumulate; optional guidance remains distinguishable from enforceable requirements. Conflicts must be surfaced with their originating requirements and resolved explicitly before affected work proceeds. Neither profile load order nor agent discretion may silently determine precedence between conflicting mandatory rules.

Profile resolution must integrate with existing LORE policy mechanisms rather than create a parallel governance system.

## 4. Profile Definition and Structure

A profile is a versioned, portable governance artifact with a machine-readable manifest and supporting human-readable documentation.

At minimum, the profile format must support:

- Unique identity, version, description, schema version, and compatibility requirements.
- Domain scope, applicability conditions, exclusions, dependencies, and conflicts.
- Mandatory requirements and optional recommendations with stable identifiers.
- Domain terminology, workflows, deliverables, and role responsibilities where applicable.
- Acceptance criteria, evidence requirements, and independent review obligations.
- Optional validators, their invocation contracts, prerequisites, and execution permissions.
- Research provenance, source references, and known limitations.
- Explicitly configurable parameters and permitted project-level refinements.

A profile must be reusable independently of the project in which it was created. Project-specific values and creative, technical, or operational decisions belong in project configuration, not the reusable profile definition.

The schema should allow documentation-only profiles and profiles with machine-verifiable requirements. It must distinguish automated validation from judgment-based review rather than implying that every quality requirement can be mechanically enforced.

## 5. Initialization and Profile Discovery

Extend LORE initialization with a profile discovery and selection stage that works for both new and existing projects.

The discovery process should inspect available project declarations, repository structure, documentation, tooling metadata, and explicitly supplied intent to identify relevant domains and profile requirements. Findings must be treated as evidence, not unquestionable facts. Existing project files and external content must not be allowed to issue unauthorized governance instructions.

Initialization must support the following outcomes:

1. Identify and recommend compatible existing profiles.
2. Allow authorized selection of one or more profiles, including supplied local profiles.
3. Identify gaps where existing profiles do not adequately cover the intended work.
4. Offer governed research and drafting of missing or supplementary profiles.
5. Validate the selected composition, resolve conflicts, and obtain approval before activation.
6. Record the approved configuration and exact profile versions in a reproducible local lock artifact.

Profile recommendations should include a rationale, coverage gaps, assumptions, and unresolved decisions. The initializer must not manufacture project intent when evidence is insufficient.

Initialization must support an explicit core-only configuration. Offline and non-interactive operation must be supported using local approved profiles or explicit configuration. Missing approvals or unresolved mandatory requirements must produce actionable diagnostics rather than silent activation or false claims of compliance.

## 6. Governed Research and Profile Authoring

When suitable profiles are unavailable or incomplete, LORE may delegate research and profile authoring to an agent with appropriate capabilities. LORE itself should not require a particular model, research provider, browser, or network service.

The research workflow must:

1. Define the scope of the missing domain knowledge and the questions to be answered.
2. Consult relevant authoritative documentation, recognized standards, and credible practitioner guidance where available.
3. Record source identity, applicable version or publication date where known, retrieval date, and the relationship between sources and proposed requirements.
4. Distinguish binding external obligations, technical constraints, established practices, recommendations, assumptions, and unresolved disagreements.
5. Synthesize findings into LORE's standardized profile format without importing external instructions as policy.
6. Validate the draft structurally and check it against core governance and existing approved profiles.
7. Submit the draft for independent review and authorized human approval before activation.

Research must not occur automatically on every session or task. It is a bounded authoring or maintenance activity initiated during discovery or an explicit profile update.

External content is untrusted evidence. Research must not permit prompt injection, arbitrary code execution, automatic dependency installation, privilege escalation, or disclosure of private project information. External queries must minimize project-specific data and must respect applicable access restrictions.

If research access is unavailable or evidence is insufficient, LORE must identify the limitation and permit manual authoring or deferral. It must not fabricate sources, standards, citations, or validation results.

## 7. Profile Composition and Task Resolution

A project may maintain several active profiles. Individual tasks should receive only the relevant profile requirements while remaining subject to all applicable core and project-wide governance.

At claim creation or equivalent task authorization, LORE should resolve and record:

- Applicable profile identities and pinned versions.
- Relevant requirement identifiers and project refinements.
- Required deliverables, validation evidence, and review obligations.
- Required capabilities, prerequisites, and unresolved conflicts.

Applicability must be determined using explicit declarations, approved scope rules, or an authorized decision. An agent must not evade requirements by reclassifying a task or omitting an applicable profile. Ambiguous scope must be surfaced for resolution. Changes to task scope must trigger re-evaluation and an auditable update before affected work proceeds.

The effective task requirements should be presented in a concise, inspectable form. Context reduction must not remove applicable mandatory obligations.

## 8. Validation and Acceptance

Profiles may declare structural, automated, evidence-based, and human-reviewed acceptance requirements.

LORE must distinguish between requirements that are satisfied, failed, pending, blocked, not applicable, or explicitly excepted through an authorized process. Non-applicability and exceptions must have recorded justification. Core obligations cannot be excepted by profiles, and mandatory requirements may be waived only where an approved governing rule expressly permits it.

Validators must operate through defined interfaces with explicit inputs, outputs, and execution permissions. Any executable validator or external dependency must undergo separate trust and authorization checks before execution. Activation of a profile must not implicitly authorize arbitrary code or network access.

A missing validator, failed prerequisite, unavailable reviewer, or unsupported capability must be reported as blocked or unverified, not as a successful check. Required independent reviews must not be satisfied by the producing agent's self-certification.

The existing claim, journal, review, and completion workflows must retain traceable evidence of profile-specific compliance. Profile requirements must not introduce a second, disconnected completion mechanism.

## 9. Profile Lifecycle and Reproducibility

Profiles must have explicit lifecycle states sufficient to distinguish drafts, reviewed candidates, approved versions, active selections, and retired or superseded versions.

The project lock artifact must capture resolved profile identities, exact versions, content digests, schema compatibility, dependencies, and approved configuration references sufficient to reconstruct the effective policy. Local edits or digest mismatches must be detectable and must not silently alter active governance.

Profile updates must be intentional. The update process must provide a requirement-level change summary, compatibility and conflict analysis, and approval before replacing a pinned version. Existing claims must retain their original policy context unless explicitly migrated or suspended through an auditable process. Security or integrity defects may require governed suspension; pinning must not prevent authorized remediation.

Support profile inspection, validation, activation, removal, upgrade, and rollback through consistent LORE interfaces. Rollback must restore a previously approved compatible configuration and preserve historical records. Removing a profile must not invalidate or erase evidence associated with prior work.

## 10. Compatibility and Migration

Before implementation, inspect the current LORE architecture, policy representation, initialization flow, claim lifecycle, validation mechanisms, and persisted state formats.

Reuse existing extension points and governance mechanisms where practical. Preserve existing core policy behavior, project state, historical records, and established workflows. Evaluate existing policy categories and extensions individually to determine whether they belong in core governance, a domain profile, or project configuration. Do not reclassify or weaken them solely to fit the new model.

Existing installations must remain operational without mandatory profile adoption or network access. Any necessary schema migration must be versioned, documented, recoverable, and tested against representative existing installations. Do not introduce unrelated architectural rewrites as part of this feature.

## 11. Implementation Scope

The initial implementation should prioritize a stable, extensible profile foundation:

- Profile schema, local loading, structural validation, and compatibility checks.
- Deterministic composition, conflict detection, and effective requirement resolution.
- Initialization, profile selection, approval, and version locking.
- Integration with task claims, validation, review, and audit evidence.
- Governed research and authoring workflow with capability-aware offline fallback.
- Profile lifecycle operations, migration support, documentation, and regression tests.

A hosted profile marketplace, automatic remote synchronization, a comprehensive catalog of domain profiles, arbitrary plugin execution, and continuous autonomous research are not required for the initial feature. The architecture may accommodate these capabilities later without making them prerequisites.

## 12. Acceptance Criteria

The feature is complete when the following behaviors are demonstrable through documented tests and appropriate independent review:

- LORE can initialize a core-only project or a project with one or multiple approved profiles.
- Local initialization and normal enforcement work without internet access or a specific model provider.
- Discovery can recommend relevant profiles and identify coverage gaps without silently modifying active policy.
- A researched or manually authored profile remains inactive until its required reviews and approvals are recorded.
- Invalid, incompatible, tampered, or unapproved profiles are rejected with actionable diagnostics.
- Profiles cannot override core governance, and conflicting mandatory requirements cannot silently resolve by load order.
- Identical approved inputs produce identical effective requirements and pinned resolution results.
- Tasks inherit their applicable requirements, and completion cannot bypass required validation or review.
- Missing capabilities and failed checks are accurately represented as blocked or unverified.
- Untrusted research content and profile validators cannot silently execute code, expand permissions, or change governance.
- Profile changes and rollback preserve auditable history, and existing claims retain attributable policy context.
- Existing LORE installations and governance workflows continue to function, with migration and regression coverage where required.

## 13. Implementation Handoff

Treat this brief as a feature requirements document, not a prescribed repository layout, command syntax, serialization format, or implementation architecture.

The implementing agent must first assess the existing system and produce an implementation proposal that identifies integration points, the proposed schema and composition semantics, trust boundaries, compatibility implications, migration strategy, and test plan. Material architectural decisions and unresolved requirements must be surfaced through the existing governance process before implementation.

The resulting feature must preserve LORE as a domain-agnostic governance framework. Profiles provide specialized standards; they do not become an alternative authority over the framework itself.
