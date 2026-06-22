# AI Hub CLI

AI Hub CLI 是一个命令行工具项目，用于安装、配置或管理 AI 相关资源。

这个公开版仓库是从内部项目导出的对外版本，已经移除了明显的内部 registry 配置、本地凭证文件和部分内部文档。

## 仓库内容

- `src/`：CLI 源码
- `package.json`：包定义
- `tsconfig.json` / `tsup.config.ts`：构建配置
- `THIRD_PARTY_NOTICES.md`：第三方声明

## 本地开发

```bash
npm install
npm run build
```

构建完成后，可以按 `package.json` 中的入口继续调试。

## 说明

公开版保留了主要代码结构，但默认配置已经改成通用占位值。你需要根据自己的环境设置：

- API 地址
- GitHub 仓库地址
- npm registry（如果不使用默认 npmjs）

## 注意

这是一份最小脱敏后的公开导出，适合在此基础上继续整理成真正可发布的开源 CLI 仓库。
