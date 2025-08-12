module.exports = {
    "extends": "@istanbuljs/nyc-config-typescript",
    "include": [
        "src/**/*.ts"
    ],
    "exclude": [
        "src/test/**",
        "**/*.d.ts",
        "out/**"
    ],
    "reporter": [
        "text",
        "html",
        "lcov",
        "json"
    ],
    "reportDir": "./coverage",
    "sourceMap": true,
    "instrument": true,
    "cache": true,
    "checkCoverage": true,
    "lines": 80,
    "statements": 80,
    "functions": 80,
    "branches": 70,
    "watermarks": {
        "lines": [80, 95],
        "functions": [80, 95],
        "branches": [70, 90],
        "statements": [80, 95]
    }
};