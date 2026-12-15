import type { LiveSiteProfile } from "./profile"
import { codemirror5Profile } from "./codemirror5"
import { codemirror6Profile } from "./codemirror6"
import { jiraProfile } from "./jira"
import { notionProfile } from "./notion"

export const LIVE_SITES: Record<string, LiveSiteProfile> = {
    cm5: codemirror5Profile,
    cm6: codemirror6Profile,
    jira: jiraProfile,
    notion: notionProfile,
}

export function liveSite(id: string): LiveSiteProfile {
    const profile = LIVE_SITES[id]
    if (!profile) {
        throw new Error(
            `Unknown live site ${JSON.stringify(id)}. Known sites: ${
                Object.keys(LIVE_SITES).join(", ")
            }`,
        )
    }
    return profile
}
