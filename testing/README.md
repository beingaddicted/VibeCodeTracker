# Testing

This folder contains all testing-related files and configurations for the VibeCodeTracker project.

## Files

### Configuration Files
- **mocha.opts** - Mocha test configuration options
- **nyc.config.js** - NYC code coverage configuration
- **test-runner.js** - Main test runner for VS Code extension testing

### Test Scripts
- **run-tests.bat** - Windows batch script to run tests
- **run-tests.sh** - Unix shell script to run tests

## Running Tests

### From Root Directory
```bash
# Run all tests
npm test

# Run unit tests only
npm run test:unit

# Run tests with coverage
npm run test:coverage

# Run tests in watch mode
npm run test:watch
```

### Direct Execution
```bash
# Windows
testing\run-tests.bat

# Unix/Linux/macOS
bash testing/run-tests.sh
```

## Test Files Location
The actual test files are located in:
- `src/test/` - TypeScript test source files
- `out/test/` - Compiled JavaScript test files (generated)
