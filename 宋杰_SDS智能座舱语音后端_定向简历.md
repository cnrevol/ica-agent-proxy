<div align="center">

# 宋杰

**Java 后端 / 智能语音 AI 后台 / 企业级全栈技术负责人**  
+86 156 4118 6829 | dlsjie@cn.ibm.com | GitHub: https://github.com/cnrevol

</div>

## 个人简介

拥有 20 年 IT 领域从业经验，长期参与企业级应用系统、数据平台、云原生服务及 AI 应用建设，覆盖需求分析、架构设计、后端开发、前端交付、测试上线和生产运维全生命周期。具备 IBM、大型日企及国内软件公司的多行业项目经验，曾负责金融、财务、供应链、电商、基础设施、医药电商等复杂业务系统交付。

核心能力聚焦 **Java 后端工程与企业级服务架构**，熟悉 Spring Boot、Spring Cloud、RESTful API、微服务拆分、数据库设计、缓存、消息队列、日志监控、性能优化与服务治理，能够面向高并发、低延迟、高稳定性场景设计可维护的后端系统。

近期持续参与 AI 与 LLM 应用建设，覆盖 Prompt、RAG、Agent、Tool Calling、Text-to-SQL、多智能体编排、上下文管理与模型服务治理。具备面向智能语音助手场景的语音 AI 后台服务设计经验，理解 **ASR、NLU、意图识别、槽位填充、对话管理、LLM 接入、RAG、TTS 与语音请求编排** 等核心链路。

具备突出的全栈交付能力，熟悉 **Vue.js 3、Composition API、Pinia、Vue Router、Vite、TypeScript、ECharts** 等前端技术，能够独立完成从后端服务、AI 能力接入到前端交互界面的端到端交付。熟悉 AWS、Azure、IBM Cloud、Docker、Kubernetes、Jenkins、CI/CD 与 DevOps 实践。

## 核心技能

**Java 后端与微服务**  
Java、Spring Boot、Spring Cloud、MyBatis、RESTful API、WebSocket/SSE、微服务架构、服务注册与发现、API 网关、限流、超时、重试、熔断、灰度发布、日志监控、性能调优。

**分布式与数据平台**  
PostgreSQL、DB2、MySQL、MongoDB、Redis、消息队列、批处理、异步任务、数据建模、复杂业务规则引擎、数据一致性、事务处理、大文件处理与稳定性优化。

**智能语音与对话系统**  
Speech Gateway、Streaming ASR、NLU、Intent Classification、Slot Filling、Dialogue Manager、TTS、会话状态管理、上下文补全、语音请求编排、低延迟交互、异常降级与可观测性。

**LLM 应用与 Agentic AI**  
Azure OpenAI、IBM watsonx、LangChain、LlamaIndex、Prompt Engineering、RAG、Embedding、Vector Search、Tool Calling、Multi-Agent Orchestration、LLM Gateway、模型路由、Token 统计、安全治理与 Fallback。

**前端工程与可视化**  
Vue.js 3、Composition API、Pinia、Vue Router、Vite、TypeScript、ECharts、响应式前端、AI 流式结果展示、数据可视化仪表盘、企业级管理端界面开发。

**云原生与工程实践**  
AWS、Azure、IBM Cloud、Docker、Kubernetes、Jenkins、Git、CI/CD、DevOps、Agile/Scrum、Waterfall、跨团队协作、技术方案评审、代码质量建设。

<div style="page-break-after: always;"></div>

## 项目经验

### 面向智能语音助手场景的语音 AI 后台服务 | Java 后端 / AI 应用架构

**项目描述：** 面向智能语音助手业务构建语音 AI 后台服务，覆盖语音输入、语音识别、语义理解、多轮对话、LLM 能力接入、知识库问答、工具调用与语音输出等核心链路。  
**主要职责：** 设计 Speech Gateway 与语音请求编排流程，接入 Streaming ASR，构建 **NLU 意图识别、槽位解析、Dialogue Manager、LLM Gateway** 等后台能力；通过 Redis 管理会话上下文、缺失槽位状态与多轮对话状态。  
**后端治理：** 设计模型调用的超时、重试、熔断、Fallback、Token 统计、参数校验、日志 Trace 与安全策略；结合 RAG 与 Tool Calling 支持知识问答和任务执行，降低语音交互延迟并提升服务稳定性。  
**技术栈：** Java、Spring Boot、Spring Cloud、WebSocket、Redis、Kafka、Python、FastAPI、Whisper/Azure Speech、Azure OpenAI、LangChain、RAG、Tool Calling、Docker、Kubernetes。

### 财务数据集成操作平台 | Java 后端 / 全栈技术负责人

**项目描述：** 为大型企业构建财务 OTC 数据集成与处理平台，支持多区域业务数据接入、规则处理、数据校验、结果查询与运营管理，提升财务处理效率和数据一致性。  
**主要职责：** 基于 Java、Spring Boot 与 PostgreSQL 设计后端服务和核心数据模型，抽象多区域相似业务规则，沉淀可复用处理流程，使同类业务逻辑开发效率提升 50% 以上。  
**后端治理：** 负责 API 设计、批处理任务、异常追踪、日志监控、数据库性能优化和云端部署；使用 Vue3、TypeScript 与 ECharts 构建管理端和数据可视化界面。  
**技术栈：** Java、Spring Boot、Python、Vue3、TypeScript、PostgreSQL、Redis、IBM Cloud、Docker、CI/CD。

### 基础设施施工管理平台 | Java 后端 / 云原生交付

**项目描述：** 面向基础设施施工现场构建管理平台和 AI 监控子系统，采集现场图像与业务数据，通过云端存储、分析与告警，为施工管理人员提供实时状态和风险信息。  
**主要职责：** 设计 Java/Spring Boot 后端服务，负责图像采集数据接入、任务状态管理、AI 识别结果存储、业务查询 API 与前端数据展示；支持现场数据异步处理和异常恢复。  
**后端治理：** 在 Azure 环境下完成云原生部署，优化数据处理链路、日志追踪、接口稳定性和前端交互体验；使用 Vue3 构建监控看板和结果查询页面。  
**技术栈：** Java、Spring Boot、Vue3、TypeScript、SQL Server、Azure、Computer Vision、Docker、RESTful API。

### 电商平台数据管理系统 | Java 后端 / 云数据处理

**项目描述：** 为零售业务平台构建商品信息管理子系统，支持大规模商品数据文件导入、清洗、校验、存储和查询，保障上下游业务系统的数据质量。  
**主要职责：** 基于 Java 与 Spring Boot 设计数据处理服务，结合 AWS S3、Lambda、Batch 优化超大文件导入流程，拆分批处理任务并增强失败重试与错误追踪能力。  
**后端治理：** 通过异步处理、批量写入、资源隔离和异常恢复提升系统稳定性，将处理速度提升约 80%；配合前端完成数据导入、状态查询与异常明细展示。  
**技术栈：** Java、Spring Boot、AWS Lambda、AWS S3、AWS Batch、MySQL、Redis、Vue3、CI/CD。

### 财务报销系统 | Java 后端 / 企业门户重构

**项目描述：** 面向大型企业财务报销业务建设数据门户，支持报销单据录入、业务流程流转、数据查询、权限控制和后续财务分析，是企业内部高频业务系统。  
**主要职责：** 使用 Java、Spring Boot 与 Vue3 重构既有系统，梳理报销流程、接口边界和数据库结构，提升代码可维护性、前后端协作效率与系统扩展能力。  
**后端治理：** 负责核心 API、权限校验、异常处理、日志记录、部署流程和生产问题排查；结合 AWS Lambda 承担部分异步任务和轻量化服务扩展。  
**技术栈：** Java、Spring Boot、Vue3、MySQL、AWS Lambda、RESTful API、Git、Jenkins。

### 医药电子商务平台 | Java 架构 / 团队负责人

**项目描述：** 参与并带领团队交付国内医药 B2B 电商平台，覆盖商品、订单、客户、资质审核、交易流程和运营后台，项目通过 CFDA 评审并正式上线运营。  
**主要职责：** 负责核心业务模块设计、Java 后端开发、服务接口定义、数据库建模和团队交付管理，推动多角色、多流程、多系统协作的业务闭环。  
**后端治理：** 使用 Spring、Dubbo 与 MySQL 构建可扩展的后端服务，关注交易一致性、接口稳定性、权限控制和上线质量，为后续同类业务积累可复用平台能力。  
**技术栈：** Java、Spring、Dubbo、MySQL、JavaScript、HTML5、团队管理、项目交付。

## 行业经验

**汽车与智能座舱方向：** 具备智能语音助手后台服务、语音 AI 链路、LLM 接入与高稳定性后端架构能力，可迁移到智能座舱 SDS 语音服务、车云协同、弱网降级、版本灰度和服务治理场景。  
**金融与财务：** 企业财务数据平台、财务报销系统、会计门户、证券交易系统、金融数据健康检查。  
**供应链与制造：** 供应链数据智能问数、商品数据管理、施工现场 AI 监控和基础设施管理平台。  
**医药与电商：** 医药 B2B 电商平台、零售电商商品数据管理、业务流程平台化建设。  
**企业 AI 与数据服务：** Text-to-SQL、RAG 知识库、智能客服、多智能体系统、数据采集和文档智能处理。

## 教育与认证

**大连理工大学 | 计算机科学与技术 学士**  
AWS Certified Solutions Architect - Professional | PMP | Azure Data Engineer | Azure OpenAI / AI 应用实践

## 语言

英语：熟练 | 日语：熟练
