<p align="center">
  <img src="apps/web/public/brand-f-color.png" alt="" width="72" height="72">
</p>

<h1 align="center">AITestHub</h1>

<p align="center"><strong>开源 AI 测试协作平台 · 官方 MCP · 配套 Skills</strong></p>

<p align="center">
  <a href="#demo">在线演示</a> · <a href="#screens">界面截图</a> · <a href="#workflow">测试工作流</a> · <a href="#skills">Skill 生态</a> · <a href="#get-started">快速开始</a> · <a href="#development">自部署</a> · <a href="./README.en.md">English</a>
</p>

<p align="center">
  <img src="docs/readme/ath-hero.svg" alt="AITestHub：从设计评审、测试执行到证据和复测" width="960">
</p>

AITestHub 把**需求、测试用例、UI/API 执行、证据、缺陷和复测**串进同一个项目。AI 可以基于需求和项目知识起草用例，在本地执行浏览器测试，或把接口文档整理为平台原生的 API 回归资产；平台保留权限、人工评审、版本和运行历史，让团队能回查每条结论从哪来。

<a id="demo"></a>

## 在线演示

[打开 AITestHub 在线演示](https://43.140.215.129/)

<a id="screens"></a>

## 界面截图

截图来自当前源码在本地运行的真实 Web 界面，使用合成项目和模拟接口响应，不代表公网服务已开放。

**项目概览**：在一处查看进行中的需求、待评审的用例、缺陷和执行记录。

![AITestHub 项目概览，显示合成项目的需求和待办](docs/readme/project-overview.png)

<details>
<summary>展开：AI 工作台</summary>

在对话中按项目和需求限定范围，从测试场景、Skill 或知识条目开始。

![AITestHub AI 工作台，显示测试场景、Skill 和知识三个入口](docs/readme/ai-workspace.png)

</details>

<a id="workflow"></a>

## 从需求到复测

**AI 负责起草、执行与整理证据；人负责批准测试范围和最终结论。** 同一个项目里，需求版本、已批准的用例修订、运行原始记录与人工结论各自保留。用例后续换版，不会把旧运行改成新结果。

```mermaid
flowchart LR
    A["需求与项目知识"] --> B["测试点与用例草稿"]
    B --> C["人工评审 · 固定执行范围"]
    C --> D["UI：本地 AI + Ego"]
    C --> E["API：平台 Worker"]
    D --> F["运行结果 · 证据 · 报告"]
    E --> F
    F --> G["缺陷跟踪 · 关联复测"]
```

| 阶段                    | AITestHub 能做什么                                                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| AI 工作台               | 在对话中引用需求版本、项目知识和附件，查看模型执行与工具回执。接入模型后可在平台使用；外部 AI 可走官方 MCP。                   |
| 需求与用例              | 用需求版本、素材和项目规则起草 UI/API 用例，在对应的 UI 或 API 用例入口评审。UI 用例可写业务目标与预期，无需预先写死每次点击。 |
| 项目接口目录与 API 回归 | 管理项目级接口定义，也可关联需求版本。回归工作台支持请求链、变量提取和断言，由平台 Worker 执行。                               |
| 测试计划与本地 UI 执行  | 计划固定已批准用例的修订。授权的本地 AI 领取 UI 范围，用 Ego 执行并回传；平台不远程启动浏览器。                                |
| 报告、缺陷与复测        | 回看原始运行、证据和人工结论；复测通过不会自动关缺陷，修复关闭需要符合当前提修要求的有效复测通过。                             |
| 项目知识                | 维护可复用的项目地图和规则；需要合并两份知识资料时，先比较差异，再选择要提交的处理结果。                                       |

查看实现：[AI 工作台](apps/web/src/workspace.tsx) · [计划与用例修订](packages/application/src/plans/service.ts) · [接口执行 Worker](apps/api-worker/src/runner.ts) · [缺陷生命周期](packages/application/src/issues/lifecycle.ts) · [官方 MCP](apps/api/src/mcp.ts)。

<a id="skills"></a>

## 配套 Skill 生态

**官方 MCP 提供平台操作入口，Skill 提供任务方法，平台仍负责权限和评审。** 按任务选用，不必一次装齐。

| 任务              | 仓库与 Skill                                                                                                                                                                                                      | 准备什么                                                             |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 设计测试点和用例  | [Case Design](https://github.com/99Like-wjj/AITestHub-CaseDesign-Skill) · [`ath-case-design`](https://github.com/99Like-wjj/AITestHub-CaseDesign-Skill/blob/main/skills/ath-case-design/SKILL.md)                 | 目标项目、需求版本、UI/API 范围。先出草稿，再评审。                  |
| 让 AI 理解项目    | [Project Knowledge](https://github.com/99Like-wjj/AITestHub-Knowledge-Skill) · [`ath-project-knowledge`](https://github.com/99Like-wjj/AITestHub-Knowledge-Skill/blob/main/skills/ath-project-knowledge/SKILL.md) | 项目地图、术语、通用规则和待整理资料。                               |
| 在本地执行 Web UI | [Ego UI Test](https://github.com/99Like-wjj/AITestHub-EgoTest-Skill) · [`ath-web-execute`](https://github.com/99Like-wjj/AITestHub-EgoTest-Skill/blob/main/skills/ath-web-execute/SKILL.md)                       | 已批准的执行范围、本地 AI、Ego 和受信宿主端口。                      |
| 建立 API 回归资产 | [API Test](https://github.com/99Like-wjj/AITestHub-ApiTest-Skill) · [`ath-api-regression`](https://github.com/99Like-wjj/AITestHub-ApiTest-Skill/blob/main/skills/ath-api-regression/SKILL.md)                    | 接口 Markdown 和目标场景，生成请求链、变量及断言，在平台调试与执行。 |

`SKILL.md` 是使用入口。实际安装、构建、打包和宿主接入方式以各仓库 README 为准。

<a id="get-started"></a>

## 快速开始

1. **准备一个项目。** 使用已有实例或[自己部署](#development)，确认需求版本、测试环境和操作权限。
2. **先评审一条用例。** 用平台 AI，或在支持 MCP 的本地 AI 宿主中用该实例签发的授权密钥接入官方 MCP（`/mcp`），再按任务选 Skill。先生成草稿，然后到平台核对并评审。
3. **执行并回查结果。** 发起已批准的本地 UI 执行，或在平台运行配置好的 API 用例；从报告检查预期、实际结果和证据。

可以先对 AI 说：

> 用 `ath-case-design`，根据这个项目的需求 V1，设计登录流程的 UI 测试点和用例草稿。先给我评审，不执行。

<a id="development"></a>

## 自部署与开发

- **本地实例：** [Docker 配置与启动](deploy/local/README.md)。
- **源码开发：** [开发规范](docs/development/README.md)、[独立 MCP 客户端](tooling/local-client/README.md)。
- **发布运维：** [CI/CD](docs/development/ci-cd.md)、[云端配置边界](deploy/personal-cloud/CONFIGURATION.md)、[运行工具](scripts/README.md)。源码更新不等于已部署实例更新。

从源码构建时，按 [package.json](package.json) 安装锁定的 Node.js 与 pnpm：

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
```

独立 MCP 客户端使用自己的锁文件，按[客户端打包说明](tooling/local-client/README.md)构建。

<a id="contributing"></a>

## 贡献与许可

请先看[贡献指南](CONTRIBUTING.md)、[AGENTS.md](AGENTS.md)和[审查清单](docs/development/review-checklist.md)。提交前运行 `pnpm quality:check`。真实实例配置、凭据和私有证据不随源码分发，详见[源码发布范围](SOURCE_PUBLICATION.md)和[安全说明](SECURITY.md)。本项目采用 [MIT License](LICENSE)。

**相关方向：** AI 测试（AI testing）、测试管理、测试自动化、UI 自动化、API 测试、回归测试、浏览器自动化、MCP、Agent Skills。
