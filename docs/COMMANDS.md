# Available NPM Commands for VibeCodeTracker

This document lists all available npm commands for the VibeCodeTracker VS Code extension project.

## 🏗️ **Build & Development Commands**

| Command | Description |
|---------|-------------|
| `npm run compile` | Compile TypeScript files to JavaScript |
| `npm run build` | Alias for compile |
| `npm run watch` | Watch TypeScript files and recompile on changes |
| `npm run dev` | Alias for watch (development mode) |
| `npm run clean` | Remove the compiled output directory |
| `npm run rebuild` | Clean and recompile everything |

## 🧪 **Testing Commands**

| Command | Description |
|---------|-------------|
| `npm test` | Run full integration tests in VS Code environment |
| `npm run test:unit` | Run unit tests with mocked VS Code API (fastest) |
| `npm run test:watch` | Run unit tests in watch mode (auto-rerun on changes) |
| `npm run test:coverage` | Run tests with coverage reporting |
| `npm run pretest` | Compile and lint before testing |

## 🔍 **Code Quality Commands**

| Command | Description |
|---------|-------------|
| `npm run lint` | Run ESLint to check for code issues |
| `npm run lint:fix` | Run ESLint and automatically fix issues |
| `npm run format` | Format code using Prettier |
| `npm run format:check` | Check if code is properly formatted |
| `npm run check` | Run compile + lint + unit tests (pre-commit check) |

## 📦 **Publishing Commands**

| Command | Description |
|---------|-------------|
| `npm run package` | Package extension into .vsix file |
| `npm run install:vsce` | Install VS Code Extension Manager globally |
| `npm run publish` | Publish extension to VS Code Marketplace |
| `npm run publish:patch` | Publish patch version (1.0.0 → 1.0.1) |
| `npm run publish:minor` | Publish minor version (1.0.0 → 1.1.0) |
| `npm run publish:major` | Publish major version (1.0.0 → 2.0.0) |

## 🚀 **Debug & Development Commands**

| Command | Description |
|---------|-------------|
| `npm run start` | Open VS Code with extension loaded for testing |
| `npm run debug` | Open VS Code with extension and test runner |
| `npm run postinstall` | Post-installation setup (if needed) |

## 🔄 **VS Code Specific Commands**

| Command | Description |
|---------|-------------|
| `npm run vscode:prepublish` | Pre-publish hook that compiles the extension |

## 📋 **Quick Reference**

### Development Workflow
```bash
# Start development
npm run dev          # Start watching for changes

# Run tests while developing
npm run test:watch   # Auto-rerun tests on changes

# Check everything before commit
npm run check        # Compile + lint + test
```

### Testing Workflow
```bash
# Quick unit tests
npm run test:unit    # Fast tests with mocks

# Full testing
npm test            # Integration tests in VS Code

# Coverage analysis
npm run test:coverage
```

### Publishing Workflow
```bash
# Prepare for publishing
npm run check       # Ensure everything passes
npm run package     # Create .vsix file

# Publish to marketplace
npm run publish:patch  # For bug fixes
npm run publish:minor  # For new features
npm run publish:major  # For breaking changes
```

### Code Quality Workflow
```bash
# Fix code issues
npm run lint:fix    # Auto-fix linting issues
npm run format      # Format code

# Check code quality
npm run lint        # Check for issues
npm run format:check # Check formatting
```

## ⚡ **Most Commonly Used Commands**

1. **`npm run dev`** - Start development with auto-compilation
2. **`npm run test:unit`** - Run unit tests quickly
3. **`npm run check`** - Verify everything works before committing
4. **`npm run package`** - Package extension for distribution
5. **`npm run start`** - Test extension in VS Code

## 🛠️ **Troubleshooting Commands**

If you encounter issues:

```bash
# Clean rebuild
npm run clean && npm install && npm run compile

# Full check
npm run check

# Clean package
rm -rf node_modules package-lock.json
npm install
npm run rebuild
```

## 📁 **Script Locations**

- **Package scripts**: Defined in `package.json`
- **Test runner**: Custom script in `test-runner.js`
- **Cross-platform test runners**: `run-tests.bat` (Windows) and `run-tests.sh` (Unix)
- **Pre-commit hook**: `pre-commit.sh`

---

## 💡 **Tips**

1. Use `npm run dev` during development for automatic recompilation
2. Use `npm run test:unit` for quick feedback during development
3. Use `npm run check` before committing code
4. Use `npm run start` to test your extension in a clean VS Code instance
5. Use `npm run test:coverage` periodically to ensure good test coverage

All commands are cross-platform and work on Windows, macOS, and Linux! 🎉