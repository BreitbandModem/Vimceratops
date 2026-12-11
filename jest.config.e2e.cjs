const { cpus } = require("node:os")

const maxWorkers = Number(process.env.E2E_WORKERS) ||
    Math.max(1, Math.min(4, Math.floor(cpus().length / 2)))

/** @type {import('jest').Config} */
module.exports = {
    testEnvironment: "node",
    testMatch: ["<rootDir>/e2e/**/*.test.ts"],
    moduleFileExtensions: ["ts", "js", "json"],
    testTimeout: 40000,
    setupFilesAfterEnv: ["<rootDir>/e2e/setup.ts"],
    maxWorkers,
    transform: {
        "^.+\\.tsx?$": [
            "ts-jest",
            {
                tsconfig: {
                    module: "CommonJS",
                    target: "ES2020",
                    lib: ["ES2020", "DOM", "DOM.Iterable"],
                    strict: false,
                    esModuleInterop: true,
                    skipLibCheck: true,
                    types: ["jest", "node"],
                },
                diagnostics: false,
            },
        ],
    },
}
