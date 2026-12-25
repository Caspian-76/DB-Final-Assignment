# 人事工作台

前端采用 Vue 3、TypeScript、Vite 和 Vue Router。会话、CSRF、表单字段、筛选和角色权限按仓库根目录的 [OpenAPI](../doc/openapi.json) 与[联调契约](../doc/联调契约.md)实现。开发代理和发布代理统一对浏览器提供同源 `/api/v1`。

## 本地启动

使用 Node.js 22.12 或更高版本。以下命令从 `Frontend` 目录运行。

```sh
npm ci
npm run build
```

开发时可在两个终端分别执行 `npm run mock` 和 `npm run dev:mock`，然后打开 [本地工作台](http://localhost:5173)。Mock 地址默认为 `127.0.0.1:8082`，业务日期固定为 2026-07-01。修改数据存放在内存中，重启 Mock 即恢复种子数据。

| 角色 | 演示账号 |
| --- | --- |
| 系统管理员 | `demo_admin` |
| 人事专员 | `demo_hr` |
| 人事主管 | `demo_lead` |
| 研发部经理 | `demo_manager` |
| 研发部员工 E001 | `demo_employee` |
| 行政部经理 | `demo_manager2` |
| 行政部员工 E002 | `demo_employee2` |

以上账号的演示密码均为 `MockPass2026!`。单独重启 Mock 时，可用 `MOCK_AI_ENABLED=0` 关闭 AI，用 `MOCK_AI_FAILURE=1` 模拟模型故障，或用 `MOCK_BACKUP_FAILURE=1` 模拟备份失败。

接入真实后端时运行 `npm run dev`，Vite 默认转发到 `http://127.0.0.1:8080`。可以用 `API_TARGET=http://127.0.0.1:其他端口 npm run dev` 覆盖。后端端口应提供 `/api/v1` 接口。服务通过 Docker 发布时，在本目录执行 `docker build -t hr-workbench .`，运行容器时通过 `BACKEND_HOST` 指定容器可达的后端地址和端口，例如同一个 Docker 网络中的 `backend:8080`。

主契约更新后运行 `npm run generate`，提交更新的 DTO 和操作元数据。

## 页面和接口

所有接口相对 `/api/v1`。

| 页面 | 接口 |
| --- | --- |
| 登录、恢复、退出、密码修改 | `/auth/*` |
| 部门树、职位和联动选项 | `/departments`、`/positions`、`/directory/options` |
| 员工档案、合同预警、人事异动 | `/employees`、`/contracts`、`/transfers` |
| 月考勤、两级请假及销假 | `/attendance`、`/leave-requests` |
| 工资核算和工资条 | `/salaries/calculate`、`/salaries` |
| 绩效、申诉、培训和结业 | `/performance`、`/trainings`、`/enrollments` |
| 人力成本、出勤、绩效和离职统计 | `/reports/*` |
| 账号、审计日志和备份 | `/accounts`、`/audit-logs`、`/backups` |
| 自然语言查询、风险和 SQL 建议 | `/ai/query`、`/ai/risks`、`/ai/suggestions`、`/ai/sql-advice` |

## 浏览器验收

```sh
npx playwright install chromium
npm test
```

测试自动启动独立的 Vite 和 Mock 实例，覆盖五角色会话与权限、窄屏、档案与合同、异动、两级请假与销假、工资条、绩效和培训、备份及 AI 开关与故障。列表操作会显示请求号，可对照处理结果。Mock 支持前端验收和演示。FE-06 的真实后端联调和数据库证据需要各模块接入后补齐。
