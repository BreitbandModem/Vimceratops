/** @type {import('jest').Config} */
module.exports = {
    testEnvironment: "jsdom",
    testMatch: ["<rootDir>/tests/**/*.test.ts"],
    moduleFileExtensions: ["ts", "js", "json"],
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
                    types: ["jest"],
                },
                diagnostics: false,
            },
        ],
    },
}
