/** Quit every browser a test file started, including the shared session used
 * by the `utils`-based suites. Without this, each file leaks a headless
 * Firefox and a geckodriver, and a repeated full run exhausts the machine. */
import { quitAllDrivers } from "./utils"

afterAll(async () => {
    await quitAllDrivers()
})
