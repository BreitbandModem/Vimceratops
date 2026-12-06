import {
    cancelOperator,
    pendingOperator,
    startOperator,
} from "../src/vim/operator"

afterEach(() => {
    cancelOperator()
    document.body.innerHTML = ""
})

test("operator state is single and scoped to the pending element", () => {
    const first = document.createElement("div")
    const second = document.createElement("div")
    document.body.append(first, second)

    startOperator(first, "d")
    expect(pendingOperator(first)).toBe("d")

    // Looking up another editor discards the stale pending operator.
    expect(pendingOperator(second)).toBeNull()
    expect(pendingOperator(first)).toBeNull()

    startOperator(first, "c")
    cancelOperator()
    expect(pendingOperator(first)).toBeNull()
})

test("operator state for a removed editor is discarded", () => {
    const detached = document.createElement("div")
    startOperator(detached, "y")
    expect(pendingOperator(detached)).toBeNull()
})
