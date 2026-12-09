/** Convert a matching `hintRules` entry into safe Tridactyl hint arguments.
 *
 * The guest only ever sends the target-selection flags the host accepts:
 * `-c`/`-C` for selectors, `-x` for exclusions, `-f` for a text filter and
 * `-J` to suppress JavaScript-only hintables. Action flags and callbacks are
 * never generated.
 */

import { HintRule, hintRuleFor, settings } from "./settings"

export function hintArgsForRule(rule: HintRule | null): string[] {
    if (!rule) return []
    const args: string[] = []
    if (rule.selector) {
        args.push(rule.includeDefaultHintables ? "-C" : "-c", rule.selector)
        // With -c the selector replaces the default targets, so drop
        // JavaScript-only hintables outside it. -C keeps the defaults,
        // including those, alongside the selector.
        if (!rule.includeDefaultHintables) args.push("-J")
    }
    if (rule.excludeSelector) args.push("-x", rule.excludeSelector)
    if (rule.textFilter) args.push("-f", rule.textFilter)
    return args
}

/** Arguments for the first rule matching `host`, or an empty list for the
 * plain Tridactyl hint. */
export function hintArgsFor(
    host: string,
    rules = settings.hintRules,
): string[] {
    return hintArgsForRule(hintRuleFor(host, { hintRules: rules }))
}
