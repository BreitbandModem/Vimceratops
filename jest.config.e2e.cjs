/** @type {import('jest').Config} */
module.exports = {
    testEnvironment: "node",
    testMatch: ["<rootDir>/e2e/**/*.test.ts"],
    moduleFileExtensions: ["ts", "js", "json"],
    testTimeout: 40000,
    setupFilesAfterEnv: ["<rootDir>/e2e/setup.ts"],
    maxWorkers: 1,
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
