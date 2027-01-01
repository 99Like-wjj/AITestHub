<h1 align="center" id="aitesthub">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/brand-horizontal-dark.svg">
    <img src="docs/readme/brand-horizontal-light.svg" width="400" alt="AITestHub">
  </picture>
</h1>

<p align="center"><a href="https://github.com/99Like-wjj/AITestHub/releases/tag/v0.1.19">正式版 v0.1.19</a> · <a href="./README.en.md">English</a> · <a href="https://62.234.98.195/">在线演示</a> · <a href="#data-flow">数据流转</a> · <a href="#design-rationale">设计理念</a> · <a href="#workflow">使用流程</a> · <a href="#comparison">自动化对比</a> · <a href="#screens">界面截图</a> · <a href="#skills">选择 Skill</a> · <a href="#get-started">快速开始</a> · <a href="#development">自部署</a></p>

AITestHub 是面向产品、测试和开发团队的开源测试协作平台。产品和测试围绕同一版需求核对用例与结果，开发从缺陷找到失败证据，提交修复后跟进复测。AI 可以参与资料分析、用例设计与修订、浏览器测试和结果整理，平台负责接口回归并保存每轮记录。

**0.1.19 的变化。** 搜索、复制和交接使用业务编号，例如 `PLAN-20261217-0001` 和 `ENV-20261217-0001-R002`。报告分开显示本轮是否结束、已执行数、未执行原因和已回传数。执行 Skill 为每个实际 UI 步骤保留完整视口截图，AI 场景另存完整对话。关键接口入参和响应、状态对比、实际下载文件可以按需附上。

<a id="data-flow"></a>

## 测试数据怎样在本地和平台之间流转

本地 AI 可以按任务选用平台的配套 Skill。项目知识库 Skill 整理规则和来源，用例设计 Skill 起草测试场景和用例，本地 UI 执行 Skill 配合 Ego 验证页面，API 测试 Skill 维护接口目录、请求链和断言。它们通过官方 MCP 与 AITestHub 交换数据。平台按当前账号权限管理团队共用的记录，并执行接口调试和回归。

[![项目知识库、用例设计、本地 UI 执行和 API 测试等配套 Skill 通过 MCP 读写平台记录。API 用例在平台执行，UI 结果从本地回传，报告和缺陷可按需读回。附件原件走平台文件通道。](docs/readme/ath-hero.svg)](docs/readme/ath-hero.svg)

1. **本地分析。** 项目成员选定需求和允许读取的资料。本地 AI 阅读需求文档、原型，按需通过 MCP 取回项目规则、接口定义或已有用例，整理出测试点、业务预期和资料缺口。工作稿保存在本地。
2. **本地提交到平台。** 本地 AI 通过 MCP 在目标项目保存需求版本、知识变更或用例草稿，并取得对象编号、修订和操作回执。执行 UI 测试时，它按本轮运行编号回传进度，并分批提交实际动作、断言结果和证据引用。需求附件、截图和日志先通过 MCP 登记，原件经同一实例的文件通道传输，平台按文件编号记录校验状态。
3. **平台内部关联。** 用例记录设计依据，评审意见关联到具体修订，测试计划把可执行的用例组织起来。每轮运行固定实际采用的范围，分别接收本地回传的 UI 结果或平台执行器产生的 API 结果。报告把本轮预期、观察和证据按用例汇总。缺陷可以关联原结果，后续复测再关联到同一缺陷。
4. **平台返回本地。** 本地 AI 主动通过 MCP 查询或领取数据。设计阶段可取回评审意见和当前用例修订，执行前可领取已批准的 UI 范围，执行后可按报告修订读取逐项结果和证据索引，再用关联的缺陷编号查询当前状态和复测记录。需要原件时，宿主按授权下载证据文件或导出的报告。下一轮工作沿用相应对象编号，仍可追溯先前版本。

<a id="design-rationale"></a>

## 为什么采用平台、Skill 和 MCP

平台负责测试数据的流转和管理。Skill 把测试方法交给团队选用的 Agent，MCP 让它能读取项目资料，并把生成的用例和执行结果写回团队正在使用的项目。

- **本地和平台使用相同的数据格式。** 配套 Skill 按平台为知识条目、用例和运行结果定义的字段、编号及修订读写数据。本地生成的 UI 草稿可直接在平台评审，API 用例可在平台调试。回传的观察和证据带有原用例和运行编号，团队省去了重新录入和手工匹配记录的工作。
- **复用成熟 Agent 的能力。** 团队可以在支持 Skill 和 MCP 的宿主中使用 GPT 等模型，沿用已有的推理、上下文管理和工具调用能力来分析需求、编写用例或通过 Ego 操作浏览器。项目维护者可以把精力集中在测试方法和协作规则上。接口测试也有明确分工，Skill 编写和维护请求与断言，平台 Worker 在指定环境中执行调试和回归。
- **技术方案可以按环节替换。** 调整用例生成策略时，主要改用例设计 Skill。更换浏览器执行方案时，改动和验证集中在 UI 执行 Skill 及其宿主适配。保留用例、结果和证据的交换契约，其他 Skill 和平台就能继续使用已有资产。交换字段发生变化时，再同步更新相关契约。
- **换人接手时，仍有同一份依据。** 本地向 AITestHub 提交本轮要共享的资料和产物。产品和测试查看同一版需求与用例，开发从关联缺陷打开产生问题的那次运行。团队按项目权限查阅记录，能看到当时的预期、观察和后续的人工判断。
- **中断后能查清进度。** 本地 UI 执行保留运行编号、已做的动作和已采集的证据。连接恢复后，本地 AI 可以查询原提交的回执，核对平台已经收到哪些结果、哪些文件仍待交付，再处理缺口。

<a id="workflow"></a>

## 团队怎样使用 AITestHub

[产品和测试的使用流程](#product-testing) · [开发人员的使用流程](#developer-workflow) · [角色分工简图](docs/readme/team-workflow.svg)

<a id="ai-stages"></a>

[![从需求与用例设计到本地 UI 测试或平台 API 回归，再到报告、缺陷修复与复测。箭头旁标出 AI 能做的事，包括生成用例和测试数据、修订断言、发起审批、查询证据、登记结论和关闭已修复缺陷。](docs/readme/ai-test-workflow.svg)](docs/readme/ai-test-workflow.svg)

<a id="product-testing"></a>

### 产品和测试共同核对需求、用例与结果

产品和测试围绕同一需求版本协作。产品人员重点核对业务预期、查看用例覆盖和测试结果，也能手工登记缺陷。测试人员把这些预期写成可执行的用例，组织评审、执行和复测。需要 AI 协助时，可以使用平台 AI 工作台，也可以用本地 AI 通过官方 MCP 连接项目。

| 阶段              | 产品和测试怎么协作                                                                                                                                                                                      | 数据在哪里管理                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 1. 明确需求       | 产品和测试核对需求、原型与验收条件。有写入权限的成员在项目中建立需求版本，关联本轮资料。用 `ath-project-knowledge` 可整理跨需求复用的规则。                                                             | “需求管理”保留需求版本与附件。“项目知识”保留通用规则、来源和修订历史。                          |
| 2. 设计用例       | 测试人员用 `ath-case-design` 梳理测试点、UI 用例和 API 业务预期。产品人员对照用例核对关键场景、澄清预期。测试人员再用 `ath-api-regression` 把接口预期写成请求和断言。                                   | “UI 用例管理”按需求和场景组织用例。“接口管理”保存接口定义，“自动化测试”保存接口用例和请求流程。 |
| 3. 评审并制定计划 | 测试人员保存 UI 评审意见，AI 可按意见修订，再由具有项目测试角色的成员批准。API 用例在项目认可的环境完整调试，断言通过且所需清理成功后，测试人员确认保存可回归修订。                                     | “测试计划”记录用例和环境。UI 计划固定已批准的修订，API 计划在启动时冻结当前有回归资格的修订。   |
| 4. 执行并查看报告 | 测试人员在本地用 `ath-web-execute` 通过 MCP 领取 UI 范围，由本地 AI 和 Ego 操作浏览器并回传证据。API 计划可手动或定时启动，由平台 Worker 执行。产品和测试都可以按需求查看这一轮的预期、实际结果和证据。 | “执行与报告”保留每轮范围、逐项结果和证据。API 调试记录可以回看请求、响应和断言轨迹。            |
| 5. 跟踪缺陷与复测 | 产品和测试可手工提报缺陷，并按用例或执行轮次查找要关联的结果。测试人员可在报告中记录人工结论，修复后登记复测。产品人员可沿同一缺陷回看验证结果。                                                        | 报告分别保留执行原判、当前上报和人工最终结论。缺陷保留关联结果的来源修订和复测记录。            |

在 Web 用例工作台批量审批时，如果实际范围包含当前筛选外的用例，页面会列出范围供确认。固定 UI 计划可在编辑范围时明确采用新的批准版本，历史运行仍引用原快照。执行与报告显示最近一次收到 UI 进度的时间，关闭平台进度展示后仍可接收本地上报和结果。

<a id="developer-workflow"></a>

### 开发人员从报告定位问题，在缺陷中跟进修复

开发人员日常主要使用“缺陷管理”和“执行与报告”。可以直接在 Web 页面处理，也可以让已连接官方 MCP 的本地 AI 按当前账号权限查询缺陷与报告。[执行报告截图](#report-screen) · [开发人员的缺陷详情截图](#issue-screen)

1. **接手缺陷。** 在“缺陷管理”的“我负责的”查看分配给自己的缺陷，或在“项目全部”的“待认领”中主动认领。打开详情，核对所属需求、严重程度、问题描述和附件。
2. **找到失败依据。** 有关联运行时，从缺陷详情打开关联结果，核对当时的用例修订、预期、实际操作和证据。也可以先从“执行与报告”打开相关运行，查看失败用例及其人工结论，再进入已关联的缺陷。
3. **修复并提交复测。** 负责人可在开始处理或转交缺陷时附上说明。修复完成，选择“提交处理，等待复测”，写明改动范围和需要验证的内容。平台保留负责人变更和处理历史。
4. **回看修复验证。** 在缺陷详情的“复测记录”查看结论、说明和附件。有关联运行时可打开原轮次，和首次失败对照。复测仍有问题时，开发根据新证据继续处理。本次提修后的最新有效复测通过后，由项目测试角色明确执行“修复关闭”。

<a id="comparison"></a>

## 比起用例库、脚本和表格分别维护，少了哪些手工交接

传统工具也能批量导入用例、定时执行脚本、统计通过率。下面比较的是团队已具备这些自动化时，需求、脚本和管理记录之间还有哪些工作要做。

| 工作               | 用例库和执行工具分别维护时                                     | AITestHub 如何处理                                                                                                        |
| ------------------ | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 整理项目资料       | 从文档摘录规则，逐条对照台账，手工登记接口。                   | AI 按索引读取相关知识，整理带来源的条目。平台能比较本地与已有条目，由人逐项选取。OpenAPI 接口定义可先预览再导入项目目录。 |
| 维护日常台账       | 在需求表里查状态，归档后再到另一份表统计待办。                 | AI 可以按项目、状态或参与范围查需求，按当前账号权限归档或恢复指定需求。项目概览直接统计待评审用例和未关闭缺陷。           |
| 需求和评审变更     | 测试人员找出受影响的用例，再把意见转给改稿的人。               | 指定需求和用例后，AI 可读取已保存的意见、修改断言并逐条回复。旧运行仍引用执行时的版本。                                   |
| 准备和执行回归     | 脚本可以自动跑，团队还需把用例、脚本版本、环境和输出对应起来。 | 本地 AI 按业务目标验证 UI。平台按已配置的环境运行 API 请求链，支持多组数据和定时计划，并记录每轮采用的修订。              |
| 汇总结果与跟踪缺陷 | 从运行日志找异常，把预期和截图抄到报告或缺陷单。               | 报告按用例汇集预期、实际观察和证据。可以从结果建缺陷或关联已有缺陷，保留执行原判、人工结论和复测记录。                    |

<a id="screens"></a>

## 从结算用例到缺陷的实际界面

以下图片由 Ego 在本地运行的 AITestHub 0.1.19 上截取。星河商城是独立的演示项目，订单、对话、模型回复与测试结果均为示例数据。

### UI 用例管理

按需求、模块和场景逐层展开。用例从 `UI-001` 起在需求内独立编号。不同需求可以重号，跨需求分享时带上项目和需求。

![UI 用例管理 · AITestHub 0.1.19](docs/readme/ui-case-library.png)

### 用例评审

查看“满减与会员券同时生效”的前置条件、操作和断言。购物车小计 260 元，满减 30 元，再减 20 元会员券，刷新后仍应支付 210 元。

![用例评审 · AITestHub 0.1.19](docs/readme/ui-case-review.png)

<a id="report-screen"></a>

### 报告复核

在失败用例中选择第 3 步。会员券仍勾选，实付却回到了 230 元。报告按实际动作显示证据，单独标出共用材料和采集缺口。

![报告复核 · AITestHub 0.1.19](docs/readme/execution-report.png)

<a id="issue-screen"></a>

### 缺陷详情

打开 `BUG-00001`，可在同一页核对关联用例、预期金额、实际结果和处理记录。

![缺陷详情 · AITestHub 0.1.19](docs/readme/issue-detail.png)

<details>
<summary>查看接口用例、测试计划、AI 工作台、项目知识和概览</summary>

### 接口用例构建

第一步读取订单，检查状态码、订单编号和支付状态，再将支付编号传给第二步。

![接口用例构建 · AITestHub 0.1.19](docs/readme/api-regression.png)

### 测试计划

固定已审版本的 UI 计划保留选定修订。“复制”先打开预填草稿，保存后才建立独立计划。

![测试计划 · AITestHub 0.1.19](docs/readme/test-plans.png)

### AI 工作台

按需求整理回归检查表。新聊天在首条消息受理后进入历史。粘贴本人的对话编号或链接时，发送前可以核对来源标题。

![AI 工作台 · AITestHub 0.1.19](docs/readme/ai-workspace.png)

### 项目知识

“优惠叠加与计价顺序”保留了计算示例与回归关注点，可供后续用例引用。

![项目知识 · AITestHub 0.1.19](docs/readme/project-knowledge.png)

### 项目概览

查看执行分布、最近执行、我参与的需求以及待处理事项。示例计划共 9 条用例，8 条通过，1 条失败。

![项目概览 · AITestHub 0.1.19](docs/readme/project-overview.png)

</details>

<a id="skills"></a>

## 按任务选择 Skill

平台 AI 随平台提供项目知识、用例设计和接口回归三套指引，每个任务固定使用启动时的规则版本。本地 AI 可安装对应的独立 Skill。Web UI 执行 Skill 在用户本机配合 Ego 工作。页面、平台 AI 和官方 MCP 按当前账号权限访问同一套业务服务。 [平台内置指引](docs/development/architecture.md#skill-guidance)

领取的正式 UI 执行范围带有 `resultPolicy: prerequisite-defect.v1` 时，本地 UI 执行 Skill 需要支持该范围字段和阻塞证据格式。 [阻塞结果契约](packages/contracts/src/ui-blockage-rules.ts)

| 我手里有什么             | 选用的 Skill                                                                                | 交付后到哪里看                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 项目文档和分散的规则     | [项目知识 · ath-project-knowledge](https://github.com/99Like-wjj/AITestHub-Knowledge-Skill) | 项目知识中的条目、差异和修订历史                                |
| 需求、原型或一批已有用例 | [用例设计 · ath-case-design](https://github.com/99Like-wjj/AITestHub-CaseDesign-Skill)      | UI 用例工作台中的草稿、断言和评审意见，或交给接口测试的业务提案 |
| 已批准的界面测试范围     | [本地 UI 执行 · ath-web-execute](https://github.com/99Like-wjj/AITestHub-EgoTest-Skill)     | 执行与报告中的逐项观察、结果和证据                              |
| 接口定义或业务请求流程   | [API 回归 · ath-api-regression](https://github.com/99Like-wjj/AITestHub-ApiTest-Skill)      | 自动化测试中的请求链、调试轨迹和可回归修订                      |

**配套 Skill 正式安装包**

[ath-case-design 0.1.18](https://github.com/99Like-wjj/AITestHub-CaseDesign-Skill/releases/download/v0.1.18/ath-case-design-0.1.18.zip) · [ath-web-execute 0.2.18](https://github.com/99Like-wjj/AITestHub-EgoTest-Skill/releases/download/v0.2.18/ath-web-execute-0.2.18.zip) · [ath-api-regression 0.1.9](https://github.com/99Like-wjj/AITestHub-ApiTest-Skill/releases/download/v0.1.9/ath-api-regression-0.1.9.zip) · [ath-project-knowledge 0.2.0](https://github.com/99Like-wjj/AITestHub-Knowledge-Skill/releases/download/v0.2.0/ath-project-knowledge-0.2.0.zip)

下载所需的 ZIP，完整解压到宿主的 Skill 目录并打开新会话。个人密钥只配置在宿主侧。

<a id="demo"></a>
<a id="get-started"></a>

## 快速开始

打开[在线演示](https://62.234.98.195/)，或使用团队自己的实例，选择有权访问的项目。

- **使用平台 AI。** 在已配置模型的 AI 工作台选中项目和需求，引用本轮资料，开始设计用例。
- **使用本地 AI。** 在支持 MCP 的宿主中配置实例的 `/mcp` 地址和个人 MCP 密钥，按任务选择 Skill。先查询目标项目和需求版本，再提交草稿。[官方 MCP 客户端说明](tooling/local-client/README.md)

<a id="development"></a>

## 自部署与源码开发

运行自己的实例可参考 [Docker 本地部署](deploy/local/README.md)。从源码构建时，使用项目锁定的 Node.js 与 pnpm 版本。[工具版本](package.json)

```sh
pnpm install --frozen-lockfile
pnpm --dir tooling/local-client --ignore-workspace install --frozen-lockfile
pnpm quality:check
pnpm build
```

独立 MCP 客户端使用自己的锁文件。开发和运维入口见[客户端构建](tooling/local-client/README.md)、[开发规范](docs/development/README.md)、[持续集成与发布](docs/development/ci-cd.md)、[云端配置](deploy/personal-cloud/CONFIGURATION.md)和[运行工具](scripts/README.md)。

要追踪一次操作，可以从工作台或 MCP 入口读起，再看文件怎样传输、计划何时固定范围，以及结果怎样进入报告和缺陷记录。[AI 工作台](apps/web/src/workspace.tsx) · [官方 MCP](apps/api/src/mcp.ts) · [本地文件通道](tooling/local-client/src/files.ts) · [测试计划](packages/application/src/plans/service.ts) · [接口执行器](apps/api-worker/src/runner.ts) · [报告读取](packages/application/src/tool-registry/report-reading.ts) · [缺陷生命周期](packages/application/src/issues/lifecycle.ts)

正式发行页提供源码归档、官方 MCP 客户端 0.1.16 和校验文件。已有实例升级前请备份数据库并核对迁移历史。0075、0076 为存量对象补齐业务编号，保留内部主键与冻结修订。应用与 Worker 应使用同一版本。

## 问题反馈与联系

欢迎通过 [GitHub Issues](https://github.com/99Like-wjj/AITestHub/issues) 或以下联系方式反馈问题、提出建议。请附上版本号、复现步骤和脱敏后的报错或截图，不要提交密码、令牌、密钥或公司内部资料。

- 作者：[99Like-wjj](https://github.com/99Like-wjj)
- 邮箱：[wjj990517@gmail.com](mailto:wjj990517@gmail.com)
- 微信：A2326543144

  <img src="docs/readme/wechat-contact-qr.png" alt="作者的微信联系二维码" width="240">

- QQ：2326543144
- X：[@99Like_ovo](https://x.com/99Like_ovo)

<a id="contributing"></a>

## 贡献与许可

提交前运行 `pnpm quality:check`。项目采用 MIT 许可，实例配置、密钥和私有证据保存在仓库外。[贡献指南](CONTRIBUTING.md) · [协作约定](AGENTS.md) · [审查清单](docs/development/review-checklist.md) · [源码发布范围](SOURCE_PUBLICATION.md) · [安全说明](SECURITY.md) · [MIT 许可](LICENSE)
