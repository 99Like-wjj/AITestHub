<p align="center">
  <img src="docs/readme/ath-hero.svg" alt="AITestHub workflow: design and review, execution, evidence, and retesting" width="960">
</p>

<h1 align="center">AITestHub</h1>

<p align="center"><strong>Open-source AI testing workspace · Official MCP · Companion Skills</strong></p>

<p align="center">
  <a href="#demo">Demo</a> · <a href="#screens">Screenshots</a> · <a href="#workflow">Workflow</a> · <a href="#skills">Skill ecosystem</a> · <a href="#get-started">Quick start</a> · <a href="#development">Self-host</a> · <a href="./README.md">简体中文</a>
</p>

AITestHub brings **requirements, test cases, UI and API execution, evidence, defects, and retests** into one project. AI can draft cases from requirements and project knowledge, run browser tests locally, or turn API documentation into regression assets. The platform records permissions, human reviews, versions, and run history so teams can trace how a result was reached.

<a id="demo"></a>

## Hosted demo and self-hosted trial

This README does not yet list a verified public visitor endpoint. To try the workflow, follow the [local Docker guide](deploy/local/README.md) and use a synthetic project for the [quick start](#get-started). Do not use real customer data or production accounts in a demo.

<a id="screens"></a>

## Screenshots

These are screenshots of the real web UI running locally from source with a synthetic project and simulated API responses. They do not show an open hosted service.

**Project overview:** See active requirements, cases awaiting review, defects, and execution records in one place.

![AITestHub project overview with synthetic requirements and pending tasks](docs/readme/project-overview.png)

<details>
<summary>Expand: AI workspace</summary>

Set the project and requirement scope, then start from a test scenario, a Skill, or project knowledge.

![AITestHub AI workspace with entry points for scenarios, Skills, and knowledge](docs/readme/ai-workspace.png)

</details>

<a id="workflow"></a>

## From requirements to retesting

**AI drafts, executes, and organizes evidence; people approve what runs and own the final conclusion.** Each project preserves requirement versions, approved case revisions, original execution records, and human conclusions separately. Updating a case does not rewrite an earlier run.

```mermaid
flowchart LR
    A["Requirements and project knowledge"] --> B["Test ideas and draft cases"]
    B --> C["Human review · Fixed run scope"]
    C --> D["UI: local AI + Ego"]
    C --> E["API: platform worker"]
    D --> F["Results · Evidence · Reports"]
    E --> F
    F --> G["Defect tracking · Linked retest"]
```

| Stage                              | What AITestHub does                                                                                                                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AI workspace                       | Reference requirement versions, project knowledge, and attachments in chat. Inspect model activity and tool receipts. Configure a model for in-platform AI, or connect an external AI host through the official MCP.     |
| Requirements and cases             | Draft UI and API cases from a requirement version, supporting materials, and project rules. Review them in the appropriate UI or API case view. UI cases can specify goals and outcomes without prescribing every click. |
| Project API catalog and regression | Manage project-level interface definitions and optionally link them to a requirement version. The regression workbench supports request chains, variable extraction, and assertions executed by a platform worker.       |
| Test plans and local UI execution  | A plan pins approved case revisions. An authorized local AI host claims the UI scope, runs it with Ego, and returns results. The platform does not launch a remote browser.                                              |
| Reports, defects, and retests      | Review the original run, supporting evidence, and human conclusions. Passing a retest does not auto-close a defect; resolving it as fixed requires a qualifying passing retest for the current submission.               |
| Project knowledge                  | Maintain reusable project maps and rules. When reconciling two sources, compare differences before selecting what to submit.                                                                                             |

Source: [AI workspace](apps/web/src/workspace.tsx) · [plans and case revisions](packages/application/src/plans/service.ts) · [API execution worker](apps/api-worker/src/runner.ts) · [defect lifecycle](packages/application/src/issues/lifecycle.ts) · [official MCP](apps/api/src/mcp.ts).

<a id="skills"></a>

## Companion Skill ecosystem

**The official MCP exposes platform operations. Skills guide the work. AITestHub enforces permissions and review.** Install only the Skills you need.

| Task                        | Repository and Skill                                                                                                                                                                                              | What to bring                                                                                                                 |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Design test cases           | [Case Design](https://github.com/99Like-wjj/AITestHub-CaseDesign-Skill) · [`ath-case-design`](https://github.com/99Like-wjj/AITestHub-CaseDesign-Skill/blob/main/skills/ath-case-design/SKILL.md)                 | A project, requirement version, and UI/API scope. Draft first, then review.                                                   |
| Organize project knowledge  | [Project Knowledge](https://github.com/99Like-wjj/AITestHub-Knowledge-Skill) · [`ath-project-knowledge`](https://github.com/99Like-wjj/AITestHub-Knowledge-Skill/blob/main/skills/ath-project-knowledge/SKILL.md) | A project map, terminology, rules, and source materials.                                                                      |
| Run web UI tests locally    | [Ego UI Test](https://github.com/99Like-wjj/AITestHub-EgoTest-Skill) · [`ath-web-execute`](https://github.com/99Like-wjj/AITestHub-EgoTest-Skill/blob/main/skills/ath-web-execute/SKILL.md)                       | An approved execution scope, a local AI host, Ego, and a trusted host port.                                                   |
| Build API regression assets | [API Test](https://github.com/99Like-wjj/AITestHub-ApiTest-Skill) · [`ath-api-regression`](https://github.com/99Like-wjj/AITestHub-ApiTest-Skill/blob/main/skills/ath-api-regression/SKILL.md)                    | Markdown API docs and a target scenario. Build request chains, variables, and assertions; debug and run them in the platform. |

`SKILL.md` is the entry point. Follow each repository's README for installation, build, packaging, and host integration.

<a id="get-started"></a>

## Quick start

1. **Prepare a project.** Use an existing instance or [self-host one](#development). Confirm the requirement version, test environment, and your permissions.
2. **Review one draft case.** Use the built-in AI or connect an MCP-capable local AI host to the instance's official `/mcp` endpoint with an authorized key. Pick a Skill for your task, generate a draft, then review it in the platform.
3. **Run and inspect the result.** Launch an approved local UI run or execute a configured API case on the platform. Open the report and compare the expectation, observed result, and evidence.

Try this prompt:

> Use `ath-case-design` to draft UI test ideas and cases for the login flow in requirement V1. Show them to me for review before running anything.

<a id="development"></a>

## Self-hosting and development

- **Run locally:** [Docker configuration and setup](deploy/local/README.md).
- **Develop from source:** [Development guide](docs/development/README.md) and [standalone MCP client](tooling/local-client/README.md).
- **Deploy and operate:** [CI/CD](docs/development/ci-cd.md), [cloud deployment configuration boundaries](deploy/personal-cloud/CONFIGURATION.md), and [operations tools](scripts/README.md). A source update does not update a running deployment.

Use the Node.js and pnpm versions pinned in [package.json](package.json):

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
```

The standalone MCP client has its own lockfile. Follow the [client packaging guide](tooling/local-client/README.md).

<a id="contributing"></a>

## Contributing and license

Read the [contribution guide](CONTRIBUTING.md), [AGENTS.md](AGENTS.md), and [review checklist](docs/development/review-checklist.md). Run `pnpm quality:check` before submitting a change. Real deployment configuration, credentials, and private evidence are not distributed with the source. See [source publication scope](SOURCE_PUBLICATION.md) and [security](SECURITY.md). AITestHub uses the [MIT License](LICENSE).

**Related topics:** AI testing, test management, test automation, UI testing, API testing, regression testing, browser automation, MCP, and agent skills.
