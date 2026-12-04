<h1 align="center" id="aitesthub">
  <a href="apps/web/public/brand-f-horizontal.png#gh-light-mode-only"><img src="apps/web/public/brand-f-horizontal.png" width="400" alt="AITestHub"></a>
  <a href="docs/readme/brand-horizontal-dark.png#gh-dark-mode-only"><img src="docs/readme/brand-horizontal-dark.png" width="400" alt="AITestHub"></a>
</h1>

<p align="center"><a href="./README.md">简体中文</a> · <a href="https://43.140.215.129/">Online demo</a> · <a href="#data-flow">Data flow</a> · <a href="#design-rationale">Design choices</a> · <a href="#workflow">Test workflow</a> · <a href="#comparison">Automation comparison</a> · <a href="#screens">Screenshots</a> · <a href="#skills">Skills</a> · <a href="#get-started">Quick start</a> · <a href="#development">Self-hosting</a></p>

AITestHub is an open-source testing workspace for product, testing, and development teams. Product and testing work from the same requirement revision. Developers trace issues back to the evidence, submit fixes, and follow the retests. AI can analyze material, draft and revise cases, run browser tests, and organize results. The platform runs API regression and keeps the records for each run.

<a id="data-flow"></a>

## How test data moves between the local host and AITestHub

A local AI can choose the platform's companion Skills to suit the task. Project Knowledge organizes rules and sources. Case Design drafts scenarios and cases. Local UI Execution works with Ego to test web pages. API Testing maintains the endpoint catalog, request chains, and assertions. The Skills exchange data with AITestHub through its official MCP endpoint. The platform manages team records under the current account's permissions and runs API debug sessions and regression plans.

[![Project Knowledge, Case Design, Local UI Execution, and API Testing exchange records through MCP. API tests run on the platform, UI results arrive from the local host, and reports and issues can be retrieved on request. File contents use the platform's file channel.](docs/readme/en/ath-hero.svg)](docs/readme/en/ath-hero.svg)

1. **Analyze locally.** A project member selects a requirement and the sources the AI may read. The AI reads the documents and prototypes, then retrieves relevant project rules, API definitions, or existing cases through MCP. Its local draft records what to test, the expected behavior, and gaps in the source material.
2. **Send work to the platform.** The local AI uses MCP to save requirement versions, knowledge changes, or case drafts in the project. It receives record IDs, revisions, and operation receipts. During a UI run, it reports progress against the run ID and submits batches of actual actions, assertion outcomes, and evidence references. For attachments, screenshots, and logs, MCP registers the file. The host transfers its contents through the same instance's file channel, and AITestHub records the verification status under the file ID.
3. **Link records inside AITestHub.** Cases cite their design sources, review comments attach to specific revisions, and plans select cases for execution. Each run freezes the scope it actually uses. UI results arrive from the local host, while API results come from a platform worker. The report groups expectations, observations, and evidence by case. Issues can link to the originating result and to subsequent retests.
4. **Retrieve data locally.** The local AI requests the records it needs through MCP. It can read review comments and current case revisions, claim an approved UI scope, or look up individual results and the evidence index for a particular report revision. A linked issue ID leads to the current status and retest history. When needed, the host can download authorized evidence files or an exported report. Later work uses the same record IDs so earlier revisions remain traceable.

<a id="design-rationale"></a>

## Why a platform, Skills, and MCP?

AITestHub manages the testing records that move between people and tools. The Skills bring testing methods to the team's chosen agent. MCP lets that agent read project material and write cases and results back to the project the team uses.

- **The local host and platform share data formats.** The companion Skills use the platform's fields, IDs, and revisions for knowledge entries, cases, and results. A locally authored UI draft opens in the review workbench, and a locally authored API case can be debugged on the platform. Returned observations and evidence identify the original case and run, saving the team the work of re-entering data and matching records by hand.
- **Teams can use an established agent.** A host that supports Skills and MCP can use a model such as GPT to analyze requirements, write cases, and operate a browser through Ego. Reusing the host's context management and tool calling lets the project focus on testing methods and collaboration. For API testing, the Skill maintains requests and assertions, while a platform worker runs them in the selected environment.
- **A technology change can stay within one part of the workflow.** A new case-writing strategy belongs in the Case Design Skill. Changing the browser execution tool mainly affects the UI Execution Skill and its host adapter. When the case, result, and evidence contracts stay compatible, the other Skills and the platform can keep using existing records. Changes to exchanged fields require corresponding contract updates.
- **A handoff preserves the context of a finding.** The local host submits the material and outputs selected for sharing. Product and testing can read the same requirement and case revisions. A developer can follow a linked issue back to the run that exposed it. Project permissions govern access to the expectation, observation, and later human assessment.
- **An interrupted delivery can be reconciled.** Local UI execution keeps the run ID, recorded actions, and captured evidence. After a connection loss, the host can read the original submission receipts, find which results reached the platform, and identify files still awaiting delivery.

<a id="workflow"></a>

## How teams use AITestHub

[Product and testing workflow](#product-testing) · [Developer workflow](#developer-workflow) · [Roles at a glance](docs/readme/en/team-workflow.svg)

<a id="ai-stages"></a>

[![Requirements feed cases and plans, followed by local UI testing or platform API regression and a run report. Findings lead to issue tracking, fixes, and retesting. The arrows show how AI can generate cases and assertions, revise records, submit approvals, retrieve evidence, record assessments, and submit issue closure.](docs/readme/en/ai-test-workflow.svg)](docs/readme/en/ai-test-workflow.svg)

<a id="product-testing"></a>

### Product and testing work from the same requirement

Product team members check business expectations, review case coverage and results, and can file issues manually. Testers turn the agreed expectations into cases and organize review, execution, and retesting. Both work against the same requirement revision. AI assistance is available in the built-in workspace or through a local AI host connected to the project over official MCP.

| Stage                            | How product and testing work together                                                                                                                                                                                                                                                                     | Where the records live                                                                                                                                        |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Agree on the requirement      | Review the requirement, prototype, and acceptance criteria together. A member with write permission creates or updates the requirement version and links its source materials. Use `ath-project-knowledge` for rules that apply across requirements.                                                      | **Requirements** holds versions and attachments. **Project knowledge** holds shared rules, sources, and revision history.                                     |
| 2. Design cases                  | Testers use `ath-case-design` to identify test objectives, draft UI cases, and specify expected API behavior. Product team members review the cases for coverage and clarify expectations. Testers use `ath-api-regression` to turn API expectations into requests and assertions.                        | **UI cases** groups cases by requirement and scenario. **API catalog** holds endpoint definitions. **API automation** holds endpoint cases and request flows. |
| 3. Review cases and build plans  | Testers save review feedback on UI cases. The AI can revise a case, then a project tester approves it. For APIs, run a full debug session in a project-approved environment. A tester confirms the revision for regression once the assertions pass and any required cleanup succeeds.                    | **Test plans** records cases and environments. A UI plan pins approved revisions. An API plan freezes the currently qualified revisions when a run starts.    |
| 4. Run tests and read the report | A tester uses `ath-web-execute` locally to claim the UI scope through MCP. The local AI operates the browser with Ego and returns evidence. A platform worker runs API plans on demand or on a schedule. Product and testing can both compare what the requirement called for with what the run observed. | **Runs and reports** holds the scope, results, and evidence for each run. API debug records show the request, response, and assertions for each step.         |
| 5. Track issues and retests      | Product and testing can file an issue manually and search by case or run to link an execution result. Testers can record a human assessment in a report and log retests after a fix. Product can follow the same issue to see the outcome. | Reports retain the original verdict, the current submitted result, and the final human assessment. Issues retain the source result revision and retest history. |

When a bulk approval in the web case workbench includes cases outside the current filter, the page lists the actual scope for confirmation. Testers can explicitly select a new approved revision when editing a fixed UI plan. Earlier runs keep their original snapshots. Runs and reports shows when UI progress was last received. The platform can still receive updates and results after the progress display is closed.

<a id="developer-workflow"></a>

### Developers investigate reports and track fixes in issues

Developers usually work in **Issues** and **Runs and reports**. They can work directly in the web UI or ask a local AI connected through official MCP to look up reports and issues using their account permissions. [Execution report](#report-screen) · [Developer's issue detail view](#issue-screen)

1. **Pick up an issue.** In **Issues**, open **Assigned to me** for assigned work, or claim an unassigned issue in the project-wide view. Read the requirement, severity, description, and attachments.
2. **Find the evidence.** If the issue has a linked result, open it to check the case revision, expected behavior, recorded actions, and evidence. You can also start in **Runs and reports**, inspect a failing case and its human assessment, and open an issue already linked to the result.
3. **Submit the fix for retesting.** As the owner, you can add a note when you start work or transfer the issue to another project member. Once the fix is ready, submit it for retesting and describe the change and what the tester should verify. The issue keeps the ownership and handling history.
4. **Check the retest.** Open the issue's retest records for the outcome, notes, and attachments. A linked run lets you compare the fix with the original failure. If the behavior still fails, use the new evidence to continue investigating. A project tester can explicitly close the issue as fixed once the latest qualifying retest for that fix has passed.

<a id="comparison"></a>

## Where teams can save manual work

Many test tools already import cases in bulk, schedule scripts, and calculate pass rates. The differences below concern the work of keeping requirements, scripts, and management records in step when those tools are maintained separately.

| Task                                      | With a separate case library and runner                                                                    | With AITestHub                                                                                                                                                                                                            |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Maintain project data                     | Someone copies rules from documents, reconciles the register, and enters endpoint definitions.             | The AI finds relevant knowledge entries and drafts updates with sources. The platform compares local and stored entries for a person to select. An OpenAPI import can be previewed before it changes the project catalog. |
| Update the project register               | A tester checks requirement states in one place and updates a separate task count after archiving records. | The AI can filter requirements by project, status, or participation and archive or restore a selected requirement with the user's permissions. The project overview counts pending cases and open issues directly.        |
| Respond to a requirement or review change | A tester identifies affected cases and sends comments to whoever maintains them.                           | For the selected requirement and cases, the AI reads saved feedback, revises assertions, and replies to each comment. Earlier runs keep their original inputs.                                                            |
| Prepare and run regression                | Scripts run automatically. The team still has to match cases to script versions, environments, and output. | Local AI checks UI behavior against a business objective. The platform runs API request chains against the configured environment, supports data rows and scheduled plans, and records the revision used in each run.     |
| Report a failure and track the fix        | Someone searches logs, then copies the expectation and screenshots into a report or issue.                 | Reports bring together expectations, observations, and evidence by case. A reviewer can file or link an issue from the result and revisit the original verdict, human assessment, and retest.                             |

<a id="screens"></a>

## What the team sees

These screenshots use a local build of the web UI with synthetic project materials, conversations, and run data. The interface labels have been translated for this guide.

**Case review.** Select a case by scenario on the left, read the assertions and evidence guidance in the center, and check the response to a review comment on the right.

![Case review showing the scenario directory, business assertions, evidence guidance, and the AI's response to a review comment](docs/readme/en/ui-case-review.png)

**API regression.** Inspect the request sequence, the variables passed between steps, and the assertions for each request.

![API workbench showing a two-step request chain and assertions for the selected request's status code and response fields](docs/readme/en/api-regression.png)

<a id="report-screen"></a>

**Execution report.** Open a failed case to inspect its recorded actions and step evidence, then check the original verdict, human assessment, and linked issue.

![Execution report showing the expectation, observation, review record, and step evidence](docs/readme/en/execution-report.png)

<a id="issue-screen"></a>

**Issue details for developers.** Open the linked result to inspect the original failure. The same issue holds the retest outcome, handling notes, and ownership history.

![Detail from a developer's issue view showing the linked result, issue actions, manual retest, and fix submission history](docs/readme/en/issue-detail.png)

<details>
<summary>View the AI workspace, project knowledge, and project overview</summary>

**AI workspace.** Conversations can be scoped to a project and requirement. The team can review the checks, expectations, evidence guidance, and open questions proposed by the AI.

![AI workspace showing a requirement conversation and a table of test checks](docs/readme/en/ai-workspace.png)

**Project knowledge.** The team can look up feature maps, business rules, and API references for a later round of testing.

![Project knowledge showing a feature map, business rules, and an index of API references](docs/readme/en/project-knowledge.png)

**Project overview.** The dashboard counts cases awaiting review, open issues, and runs in the selected project. Personal tasks lead back to the relevant records.

![Project overview showing requirements, reviews, open issues, and the latest run](docs/readme/en/project-overview.png)

</details>

<a id="skills"></a>

## Choose a Skill for the task

The platform bundles guidance for project knowledge, case design, and API regression. Each built-in AI task pins the guidance revision it starts with. A local AI host can install the companion Skills, and the Web UI Execution Skill runs with Ego on the user's machine. The web UI, built-in AI, and official MCP endpoint use the same business services under the current account's permissions. [Bundled guidance](docs/development/architecture.md#skill-guidance)

When a claimed UI execution scope includes `resultPolicy: prerequisite-defect.v1`, use a local UI Execution Skill that supports the scope field and the blockage evidence format. [Blockage result contract](packages/contracts/src/ui-blockage-rules.ts)

| Starting material                                | Skill                                                                                                                       | Where to find the result                                                                          |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Project documents and scattered rules            | [Project knowledge · ath-project-knowledge](https://github.com/99Like-wjj/AITestHub-Knowledge-Skill/blob/main/README.en.md) | Knowledge entries, comparisons, and revision history                                              |
| A requirement, prototype, or existing cases      | [Case design · ath-case-design](https://github.com/99Like-wjj/AITestHub-CaseDesign-Skill/blob/main/README.en.md)            | UI drafts, assertions, and comments in the case workbench, or a coverage proposal for API testing |
| An approved scope for browser testing            | [Local UI execution · ath-web-execute](https://github.com/99Like-wjj/AITestHub-EgoTest-Skill/blob/main/README.en.md)        | Observations, results, and evidence for each case under Runs and reports                          |
| Endpoint definitions or a multi-request workflow | [API regression · ath-api-regression](https://github.com/99Like-wjj/AITestHub-ApiTest-Skill/blob/main/README.en.md)         | Request chains, debug traces, and regression-qualified revisions in API automation                |

<a id="demo"></a>
<a id="get-started"></a>

## Quick start

Open the [online demo](https://43.140.215.129/) or your team's instance and select a project you can access.

- **Built-in AI.** In a workspace with a configured model, select the project and requirement and reference the materials for this round of case design.
- **Local AI.** Configure your instance's `/mcp` endpoint and personal MCP key in a compatible host, then choose a Skill for the task. Read the target project and requirement revision before submitting a draft. [Official MCP client guide](tooling/local-client/README.md)

<a id="development"></a>

## Self-hosting and building from source

Follow the [local Docker guide](deploy/local/README.md) to run your own instance. To build from source, use the Node.js and pnpm versions pinned in the [package manifest](package.json).

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
```

The standalone MCP client uses its own lockfile. See the [client build guide](tooling/local-client/README.md), [development standards](docs/development/README.md), [CI/CD](docs/development/ci-cd.md), [cloud configuration](deploy/personal-cloud/CONFIGURATION.md), and [operations tools](scripts/README.md).

To trace an operation in code, start with the workspace or MCP entry point and follow the file transfer, frozen plan scope, or result through to its report and linked issue. [AI workspace](apps/web/src/workspace.tsx) · [Official MCP](apps/api/src/mcp.ts) · [Local file channel](tooling/local-client/src/files.ts) · [Test plans](packages/application/src/plans/service.ts) · [API worker](apps/api-worker/src/runner.ts) · [Report reads](packages/application/src/tool-registry/report-reading.ts) · [Issue lifecycle](packages/application/src/issues/lifecycle.ts)

<a id="contributing"></a>

## Contributing and license

Run `pnpm quality:check` before submitting changes. AITestHub is MIT licensed. Deployment settings, credentials, and private evidence belong outside the repository. [Contributing](CONTRIBUTING.md) · [Agent instructions](AGENTS.md) · [Review checklist](docs/development/review-checklist.md) · [Publication scope](SOURCE_PUBLICATION.md) · [Security](SECURITY.md) · [MIT license](LICENSE)
