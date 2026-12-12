/** Production stand-in for the test hook.
 *
 * The e2e harness imports the real module; a release build resolves
 * `./testhook` here so the bundled XPI contains no storage API references
 * and no test-only code at all.
 */
export function recordTestClip(_text: string): void {}

export function markReady(): void {}
