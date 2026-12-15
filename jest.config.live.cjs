/** On-demand live-site matrix probe (manual login, real websites). Not part
 * of CI or `npm run test:e2e`; run through `npm run test:live -- --site ...`.
 * @type {import('jest').Config} */
module.exports = {
    testEnvironment: "node",
    testMatch: ["<rootDir>/e2e/live/**/*.live.ts"],
    moduleFileExtensions: ["ts", "js", "json"],
    testTimeout: 180000,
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
