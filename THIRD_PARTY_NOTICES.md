# Third-Party Notices

`hctctl` 是 HCT 内部 Agent 资源管理 CLI。本仓库自身代码采用闭源(HCT 内部使用)。

## 第三方代码与许可

本项目**不包含**任何来自第三方开源项目的源代码副本。

## 参考但未直接复用的项目

以下项目是 MCP 客户端管理领域的优秀开源参考。`hctctl` 在设计 `src/adapters/mcp/clients.ts` 时参考了这些项目处理同类问题的**思路**(各 IDE 客户端 MCP 配置文件路径、JSON 字段名等公开事实信息),但**未直接复制其源代码**,所有代码组织、接口设计、命名均为 hctctl 原创。

| 项目 | 许可 | URL |
|---|---|---|
| smithery-ai/cli | AGPL-3.0 | https://github.com/smithery-ai/cli |
| pathintegral-institute/mcpm.sh | MIT | https://github.com/pathintegral-institute/mcpm.sh |
| michaellatman/mcp-get | MIT | https://github.com/michaellatman/mcp-get |

各客户端配置路径/JSON 格式均来自其官方文档:
- Claude Code: https://docs.claude.com/en/docs/claude-code/mcp
- Cursor: https://docs.cursor.com/context/model-context-protocol
- Windsurf: https://docs.windsurf.com/windsurf/mcp
- VS Code: https://code.visualstudio.com/docs/copilot/chat/mcp-servers

## 运行时依赖(npm packages)

| 依赖 | 许可 |
|---|---|
| commander | MIT |
| chalk | MIT |
| ora | MIT |
| open | MIT |
